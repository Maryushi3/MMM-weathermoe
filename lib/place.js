"use strict";
// One place: when to ask which source, what counts, and the finished screens. No MagicMirror code here.

const { HOUR, nowHour } = require("./time");
const { EXPERTS, GROUPS, serves, interval, ask } = require("./sources");
const store = require("./store");

const MINUTE = 60;
const EARLY_MS = 5000;
/** Nobody stands there waiting, and Open-Meteo requests queue. */
const GIVE_UP_MS = 60000;
/** After a refresh where nobody answered, minutes until the next try. */
const RETRY = [1, 2, 5, 10];
/** A source that is down keeps its vote this long after it should have been refreshed. When all are down, nobody loses it. */
const KEEP = 3 * HOUR;
/** The random words and faces (guide, 7.7) change with new data, but not more often than this. */
const DICE = 30 * MINUTE;

class Place {
	constructor ({ lat, lon, timezone, userAgent, file, log, clock = () => Date.now() / 1000, http, pauses, onChange = () => {} }) {
		Object.assign(this, { lat, lon, timezone, userAgent, file, log, clock, http, pauses, onChange });
		this.data = store.load(file);
		this.groups = GROUPS.filter((group) => serves(group, lat, lon));
		this.experts = EXPERTS.filter(({ group }) => serves(group, lat, lon));
		this.busy = false;
		this.failures = 0;
		this.nextTry = 0;
		this.tried = {};
		this.hour = nowHour(clock());
	}

	/** UTC seconds of the newest answer, 0 when there is none. */
	newest () {
		return Math.max(0, ...Object.values(this.data.answers).map((a) => a.at));
	}

	due (now) {
		return this.groups.filter((group) => {
			if (this.data.notBefore[group] > now) return false;
			const last = this.tried[group] === undefined ? this.lastOf(group) : this.tried[group];
			// A clock that was set back must not stop the updates.
			// A source that failed is asked again at the next round, even when its answers would last longer.
			const pause = this.tried[group] === undefined ? interval(group) : 30 * MINUTE;
			return now - last >= pause - 30 || last > now + MINUTE;
		});
	}

	lastOf (group) {
		return Math.max(0, this.data.asked && this.data.asked[group] || 0);
	}

	/** Called often. Cheap when there is nothing to do. */
	async tick () {
		const now = this.clock();
		if (nowHour(now) !== this.hour) {
			this.hour = nowHour(now);
			this.onChange();
		}
		// An old answer that has just run out leaves the screen now, not with the next refresh.
		if (!this.busy && this.who !== undefined && this.who !== this.votes()) {
			this.who = this.votes();
			this.onChange();
		}
		if (this.busy || (now < this.nextTry && this.nextTry - now <= RETRY[RETRY.length - 1] * MINUTE)) return;
		const groups = this.due(now);
		if (groups.length) await this.refresh(groups, now);
	}

	async refresh (groups, now) {
		this.busy = true;
		const first = !this.newest() || now - this.newest() >= 24 * HOUR;
		const stop = new AbortController();
		const giveUp = setTimeout(() => stop.abort(), GIVE_UP_MS);
		// Only when nothing is on the screen yet: an early result with 5 sources.
		const early = first ? setTimeout(() => this.good >= 5 && this.onChange(), EARLY_MS) : null;
		this.good = 0;
		const problems = [];
		const ctx = {
			lat: this.lat, lon: this.lon, timezone: this.timezone, userAgent: this.userAgent,
			signal: stop.signal, http: this.http, pauses: this.pauses, now, memory: this.data, log: this.log
		};
		try {
			await Promise.all(groups.map(async (group) => {
				const results = await ask(group, ctx);
				let answered = false;
				for (const [id, r] of Object.entries(results)) {
					if (r.error) {
						problems.push(`${id}: ${r.error}`);
						continue;
					}
					answered = true;
					this.data.covers[id] = !r.uncovered;
					if (r.uncovered) delete this.data.answers[id];
					else {
						this.data.answers[id] = { at: now, forecasts: r.forecasts };
						this.good++;
						if (!(this.data.dice <= now && now < this.data.dice + DICE)) this.data.dice = now;
					}
					if (r.notBefore) this.data.notBefore[group] = r.notBefore;
				}
				if (answered) {
					delete this.tried[group];
					this.data.asked = { ...this.data.asked, [group]: now };
				} else this.tried[group] = now;
			}));
		} finally {
			clearTimeout(giveUp);
			clearTimeout(early);
			this.busy = false;
		}
		if (this.good) {
			this.failures = 0;
			this.nextTry = 0;
			if (problems.length) this.log.warn(`${this.good} sources answered, these did not: ${problems.join("; ")}`);
			else this.log.info(`${this.good} sources answered`);
			try {
				await store.save(this.file, this.data);
			} catch (e) {
				this.log.warn(`could not save the forecast: ${e.message}`);
			}
		} else if (problems.length) {
			// Nobody answered: probably no internet. Ask again soon, but less and less often.
			this.tried = {};
			this.nextTry = this.clock() + RETRY[Math.min(this.failures, RETRY.length - 1)] * MINUTE;
			this.failures++;
			this.log.warn(`no source answered, next try in ${Math.round((this.nextTry - this.clock()) / MINUTE)} min (${problems[0]})`);
		}
		this.who = this.votes();
		this.onChange();
	}

	votes () {
		return this.snapshot().answered.join();
	}

	/** What the screen builder needs: who votes, who could have, and how old it is. */
	snapshot () {
		const newest = this.newest();
		// Without internet time stands still here: then all are equally old and nobody is dropped.
		const at = Math.min(this.clock(), newest + 30 * MINUTE);
		const voters = [];
		const answered = [];
		const silent = [];
		for (const { id, group, world } of this.experts) {
			const a = this.data.answers[id];
			if (a && Math.max(a.at + interval(group), this.data.notBefore[group] || 0) + KEEP >= at) {
				voters.push(...a.forecasts);
				answered.push(id);
			} else if (this.data.covers[id] === undefined ? world : this.data.covers[id]) silent.push(id);
		}
		return { forecasts: voters, answered, silent, at: newest, dice: this.data.dice || newest, sun: this.data.sun, tried: this.failures > 0 };
	}
}

module.exports = { Place, KEEP };
