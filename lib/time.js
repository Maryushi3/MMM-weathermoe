"use strict";
// Time zones, day borders and the sun. No MagicMirror code here.

const HOUR = 3600;
const formatters = new Map();

function formatter (tz) {
	if (!formatters.has(tz)) {
		formatters.set(tz, new Intl.DateTimeFormat("en-US", {
			timeZone: tz,
			hourCycle: "h23",
			year: "numeric",
			month: "2-digit",
			day: "2-digit",
			hour: "2-digit",
			minute: "2-digit"
		}));
	}
	return formatters.get(tz);
}

const localCache = new Map();

/** UTC seconds -> { date: "YYYY-MM-DD", hour, minute } at the place. */
function local (tz, sec) {
	const key = `${tz}|${sec}`;
	let found = localCache.get(key);
	if (!found) {
		const p = {};
		for (const part of formatter(tz).formatToParts(new Date(sec * 1000))) p[part.type] = part.value;
		found = { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour), minute: Number(p.minute) };
		if (localCache.size > 5000) localCache.clear();
		localCache.set(key, found);
	}
	return found;
}

/** Calendar math, so 23 and 25 hour days do not matter. */
function addDays (date, n) {
	const [y, m, d] = date.split("-").map(Number);
	return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** Local wall time at the place -> UTC seconds. A time that a clock change skips moves on by the change. */
function toUtc (tz, date, hour = 0, minute = 0) {
	const [y, m, d] = date.split("-").map(Number);
	const wall = Date.UTC(y, m - 1, d, hour, minute) / 1000;
	const offsetAt = (sec) => {
		const l = local(tz, sec);
		const [ly, lm, ld] = l.date.split("-").map(Number);
		return Date.UTC(ly, lm - 1, ld, l.hour, l.minute) / 1000 - sec;
	};
	const before = wall - offsetAt(wall - 24 * HOUR);
	if (before + offsetAt(before) === wall) return before;
	const after = wall - offsetAt(wall + 24 * HOUR);
	if (after + offsetAt(after) === wall) return after;
	return before;
}

const pad = (n) => String(n).padStart(2, "0");

/** "HH:MM" at the place. */
function clock (tz, sec) {
	const l = local(tz, sec);
	return `${pad(l.hour)}:${pad(l.minute)}`;
}

const nowHour = (sec) => Math.floor(sec / HOUR) * HOUR;

/** Some engines accept timeZone and ignore it (guide, section 4). */
function zonesWork () {
	try {
		return clock("Asia/Kolkata", Date.UTC(2026, 0, 1) / 1000) === "05:30";
	} catch {
		return false;
	}
}

function validZone (tz) {
	if (typeof tz !== "string" || !tz) return false;
	try {
		formatter(tz);
		return true;
	} catch {
		return false;
	}
}

function sun (sec, lat, lon) {
	const rad = Math.PI / 180;
	const d = new Date(sec * 1000);
	const doy = Math.floor((sec * 1000 - Date.UTC(d.getUTCFullYear(), 0, 1)) / 86400000) + 1;
	const decl = -23.44 * Math.cos(2 * Math.PI / 365 * (doy + 10)) * rad;
	const angle = (d.getUTCHours() + d.getUTCMinutes() / 60 + lon / 15 - 12) * 15 * rad;
	const elevation = Math.asin(Math.sin(lat * rad) * Math.sin(decl) + Math.cos(lat * rad) * Math.cos(decl) * Math.cos(angle)) / rad;
	return { elevation, up: elevation > -0.83 };
}

module.exports = { HOUR, local, addDays, toUtc, clock, nowHour, zonesWork, validZone, sun };
