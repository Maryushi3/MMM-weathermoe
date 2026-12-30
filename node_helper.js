"use strict";

const path = require("path");
const Log = require("logger");
const NodeHelper = require("node_helper");
const { check } = require("./lib/config");
const { Place } = require("./lib/place");
const { calculate, screen } = require("./lib/screen");

const TICK_MS = 20000;

module.exports = NodeHelper.create({
	start () {
		this.places = new Map();
		this.instances = new Map();
		this.timer = setInterval(() => this.tick(), TICK_MS);
	},

	stop () {
		clearInterval(this.timer);
	},

	tick () {
		for (const entry of this.places.values()) {
			entry.place.tick().catch((e) => Log.error(`[MMM-weathermoe] ${e.stack}`));
		}
	},

	socketNotificationReceived (notification, payload) {
		if (notification !== "WEATHERMOE_HELLO") return;
		const { id, config, language, have } = payload;
		const key = JSON.stringify([config, language]);
		let instance = this.instances.get(id);
		if (!instance || instance.key !== key) {
			instance = { key, view: null, version: "" };
			this.instances.set(id, instance);
			const checked = check(config, language);
			if (checked.error) {
				Log.error(`[MMM-weathermoe] ${checked.error}`);
				this.show(id, instance, { state: "message", title: "", message: checked.error });
				return;
			}
			instance.options = checked.options;
			instance.entry = this.entry(checked.place);
			this.draw(id, instance);
			this.tick();
			return;
		}
		// The hello repeats, so a browser that missed something, or a restarted server, gets back in step.
		if (have !== instance.version && instance.view) this.sendView(id, instance);
	},

	/** Everybody who shows the same place shares its requests. */
	entry (config) {
		const key = [config.lat, config.lon, config.timezone].join("_").replace(/[^\w.-]/g, "-");
		if (!this.places.has(key)) {
			const log = {
				info: (m) => Log.info(`[MMM-weathermoe] ${m}`),
				warn: (m) => Log.warn(`[MMM-weathermoe] ${m}`)
			};
			const entry = { config, calc: null };
			entry.place = new Place({ ...config, file: path.join(this.path, "data", `${key}.json.gz`), log, onChange: () => this.changed(entry) });
			this.places.set(key, entry);
		}
		return this.places.get(key);
	},

	changed (entry) {
		entry.calc = null;
		for (const [id, instance] of this.instances) if (instance.entry === entry) this.draw(id, instance);
	},

	draw (id, instance) {
		const { entry, options } = instance;
		try {
			const now = Date.now() / 1000;
			const snapshot = entry.place.snapshot();
			if (snapshot.forecasts.length && (!entry.calc || entry.calc.hour0 !== Math.floor(now / 3600) * 3600)) entry.calc = calculate(snapshot, entry.config, now);
			this.show(id, instance, screen(snapshot, entry.config, options, now, entry.calc));
		} catch (e) {
			// Keep what is on the screen, the next hour or answer tries again.
			Log.error(`[MMM-weathermoe] ${e.stack}`);
		}
	},

	show (id, instance, view) {
		const text = JSON.stringify(view);
		if (text === instance.text) return;
		instance.text = text;
		instance.view = view;
		instance.version = `${Date.now()}-${Math.random()}`;
		this.sendView(id, instance);
	},

	sendView (id, instance) {
		this.sendSocketNotification("WEATHERMOE_VIEW", { id, version: instance.version, view: instance.view });
	}
});
