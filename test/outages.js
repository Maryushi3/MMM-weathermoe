"use strict";
// Life on a wall without internet, with a made-up clock and made-up sources: node test/outages.js

const assert = require("assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const zlib = require("zlib");
const { Place } = require("../lib/place");
const { screen } = require("../lib/screen");
const { decorate, rabbis, MOOD, MOOD_FACE } = require("../lib/moe");
const { check } = require("../lib/config");
const { fake, reply, HOUR } = require("./fake");

const START = Date.UTC(2026, 11, 22, 11, 5) / 1000; // 12:05 in Warsaw
const dir = fs.mkdtempSync(path.join(process.env.WM_TEST_DIR || os.tmpdir(), "weathermoe-"));
let files = 0;

const calm = (t) => ({ temp: 5 + 3 * Math.sin((t % 86400) / 86400 * 2 * Math.PI - 2), feels: 2, mm: 0, wind: 18, cloud: 90, pressure: 1015, code: 3 });

function setup ({ weather = calm, timezone = "Europe/Warsaw", lat = 52.23, lon = 21.01, file, start = START, ...rest } = {}) {
	const s = { now: start, down: () => false, logs: [], changes: 0 };
	const seen = [];
	const { http, stats } = fake({ weather, timezone, clock: () => s.now, down: (u) => s.down(u), seen, ...rest });
	const log = { info: (m) => s.logs.push(m), warn: (m) => s.logs.push(m) };
	s.file = file || path.join(dir, `${files++}.json.gz`);
	s.seen = seen;
	s.stats = stats;
	s.place = new Place({ lat, lon, timezone, userAgent: "test/1 (test)", file: s.file, log, http, pauses: [1, 2], clock: () => s.now, onChange: () => s.changes++ });
	s.view = (o = {}) => screen(s.place.snapshot(), { lat, lon, timezone }, { lang: "en", days: 5, windUnit: "kmh", hours: 6, showWind: true, showSun: true, showHours: true, ...o }, s.now);
	/** Lets time pass in steps of 20 s like the real timer, or in bigger ones. */
	s.pass = async (seconds, step = 60) => {
		for (const end = s.now + seconds; s.now < end;) {
			s.now += step;
			await s.place.tick();
		}
	};
	return s;
}
const noInternet = () => true;

const TESTS = {
	async "every source gives the same rain hour, wind and temperature" () {
		// 3 mm from 18:00 to 19:00 UTC, everything else dry. It is in the wttr block that starts at 17:00 UTC.
		const rain = START - START % HOUR + 7 * HOUR;
		const weather = (t) => ({ ...calm(t), mm: t === rain ? 3 : 0, code: t === rain ? 61 : 3 });
		const s = setup({ spread: 0, weather });
		const us = setup({ spread: 0, weather, lat: 40.71, lon: -74.01 }); // for NWS, still with Warsaw's clock
		await Promise.all([s.place.tick(), us.place.tick()]);
		const answers = { ...us.place.data.answers, ...s.place.data.answers };
		assert.equal(Object.keys(answers).length, 9 + 6 + 6, Object.keys(answers).join());
		for (const [id, { forecasts }] of Object.entries(answers)) {
			for (const f of forecasts) {
				const at = (name, t) => f.vars[name].v[(t - f.vars[name].t0) / HOUR];
				const total = f.vars.precip.v.reduce((a, b) => a + (b || 0), 0);
				assert(Math.abs(total - 3) < 0.01, `${id} rain total ${total}`);
				const want = { wttr: 1, nws: 1.5 }[id] || 3;
				assert(Math.abs(at("precip", rain) - want) < 0.01, `${id} rain at the hour: ${at("precip", rain)}`);
				assert(Math.abs(at("wind", rain + HOUR * (id === "wttr" ? 1 - 2 : 0)) - 18) < 0.01, `${id} wind`);
			}
		}
	},
	async "models that do not cover the place are not experts" () {
		const s = setup();
		await s.place.tick();
		const snap = s.place.snapshot();
		assert.equal(snap.silent.length, 0);
		assert.equal(s.view().warning, "");
		assert.equal(s.view().state, "ok");
		assert(s.stats.most <= 3, `${s.stats.most} requests at once to Open-Meteo`);
		assert(s.seen.every((x) => x.userAgent === "test/1 (test)"));
	},
	async "no internet at boot, then it comes back" () {
		const s = setup();
		assert.equal(s.view().message, "waiting for the forecast");
		s.down = noInternet;
		await s.place.tick();
		assert.equal(s.view().message, "no data");
		await s.pass(3 * HOUR);
		const tries = s.seen.length;
		assert(tries < 28 * 25, `${tries} requests in 3 hours without internet`);
		s.down = () => false;
		await s.pass(11 * 60);
		assert.equal(s.view().state, "ok");
	},
	async "internet lost for hours: age from 3 h, no data from 24 h, then recovery" () {
		const s = setup();
		await s.place.tick();
		s.down = noInternet;
		await s.pass(2 * HOUR + 1800);
		assert.equal(s.view().age, "");
		assert.equal(s.view().warning, "");
		await s.pass(1800);
		assert.equal(s.view().age, "3 h old");
		await s.pass(20 * HOUR, 300);
		assert.equal(s.view().age, "23 h old");
		assert.equal(s.view().state, "ok");
		await s.pass(HOUR);
		assert.equal(s.view().message, "no data");
		s.down = () => false;
		await s.pass(11 * 60);
		assert.equal(s.view().state, "ok");
		assert.equal(s.view().age, "");
	},
	async "one source down never hurts, and is asked again" () {
		const s = setup();
		s.down = (u) => u.includes("met.no") && reply(500, "broken");
		await s.place.tick();
		assert.equal(s.view().state, "ok");
		assert.deepEqual(s.place.snapshot().silent, ["metno"]);
		assert.equal(s.seen.filter((x) => x.url.includes("met.no")).length, 3, "5xx: two more tries");
		s.down = () => false;
		await s.pass(31 * 60);
		assert.deepEqual(s.place.snapshot().silent, []);
	},
	async "only the services answer: says so, in both languages" () {
		const s = setup();
		s.down = (u) => u.includes("open-meteo") && reply(503, "busy");
		await s.place.tick();
		assert.equal(s.place.snapshot().answered.length, 5);
		assert.equal(s.view().warning, "");
		s.down = (u) => !u.includes("met.no") && !u.includes("smhi") && !u.includes("fmi") && !u.includes("brightsky") && reply(503, "busy");
		// 4 services left, 9 world models, wttr and 6 ensembles silent. NWS has no say in Warsaw.
		const t = setup();
		t.down = s.down;
		await t.place.tick();
		assert.equal(t.view().warning, "Only 4 of your 20 experts answered.");
		assert.equal(t.view({ lang: "pl" }).warning, "Odpowiedziało tylko 4 z 20 twoich ekspertów.");
	},
	async "a changed format is a failure, not a crash" () {
		const s = setup();
		s.down = (u) => u.includes("smhi") && reply(200, "<html>new site</html>");
		await s.place.tick();
		assert(s.logs.some((l) => l.includes("smhi: the format changed")));
		assert.equal(s.view().state, "ok");
	},
	async "not covered is no failure" () {
		const s = setup({ lat: 25, lon: -100, timezone: "America/Monterrey" }); // inside the NWS box, but Mexico
		s.down = (u) => u.includes("weather.gov") && reply(404, "{}");
		await s.place.tick();
		assert.equal(s.place.data.covers.nws, false);
		assert(!s.place.snapshot().silent.includes("nws"));
		assert(!s.logs.some((l) => l.includes("nws")));
	},
	async "a retired model id is dropped and remembered for a day" () {
		const s = setup();
		const id = "jma_seamless";
		s.down = (u) => u.includes("api.open-meteo.com/v1/forecast") && u.includes(id) && reply(400, { error: true, reason: `Data corrupted at path ''. Cannot initialize Models from invalid String value ${id}.` });
		await s.place.tick();
		assert.equal(s.seen.filter((x) => x.url.includes("/v1/forecast")).length, 2);
		assert(s.place.snapshot().silent.includes(id));
		await s.pass(31 * 60);
		assert.equal(s.seen.filter((x) => x.url.includes("/v1/forecast")).length, 3);
		s.down = () => false;
		await s.pass(25 * HOUR, 300);
		assert(s.place.snapshot().answered.includes(id));
	},
	async "a 400 that names nobody: asked one by one, 3 at a time" () {
		const s = setup();
		s.down = (u) => u.includes("api.open-meteo.com/v1/forecast") && new URL(u).searchParams.get("models").includes(",") && reply(400, { error: true, reason: "something else" });
		await s.place.tick();
		assert.equal(s.place.snapshot().silent.length, 0);
		assert(s.stats.most <= 3);
	},
	async "restart: the saved result shows at once, without new requests" () {
		const s = setup();
		await s.place.tick();
		const before = JSON.stringify(s.view());
		const again = setup({ file: s.file });
		assert.equal(JSON.stringify(again.view()), before);
		again.now += 60;
		await again.place.tick();
		assert.equal(again.seen.length, 0);
	},
	async "saved data with another format number is thrown away, a broken file too" () {
		const s = setup();
		await s.place.tick();
		const data = JSON.parse(zlib.gunzipSync(fs.readFileSync(s.file)));
		fs.writeFileSync(s.file, zlib.gzipSync(JSON.stringify({ ...data, format: data.format - 1 })));
		assert.equal(setup({ file: s.file }).view().state, "message");
		fs.writeFileSync(s.file, "half a fi");
		assert.equal(setup({ file: s.file }).view().state, "message");
	},
	async "requests: every 30 minutes, ensembles every 2 hours, MET Norway not before Expires" () {
		const s = setup();
		await s.place.tick();
		s.seen.length = 0;
		await s.pass(6 * HOUR);
		const count = (x) => s.seen.filter((y) => y.url.includes(x)).length;
		assert.equal(count("brightsky"), 12);
		assert.equal(count("ensemble-api"), 18);
		assert(count("met.no") >= 10 && count("met.no") <= 12, `${count("met.no")}`);
	},
	async "a full hour passes without internet: now moves on" () {
		const s = setup({ weather: (t) => ({ ...calm(t), temp: Math.round((t - START) / HOUR) }), spread: 0.4 });
		await s.place.tick();
		s.down = noInternet;
		const a = s.view();
		const changes = s.changes;
		await s.pass(HOUR);
		const b = s.view();
		assert(s.changes > changes);
		assert.equal(parseInt(b.now.temp, 10), parseInt(a.now.temp, 10) + 1);
		assert.notEqual(a.hours[0].time, b.hours[0].time);
	},
	async "the day's lines at 16:59, 17:00, 21:00, midnight and 04:00" () {
		const s = setup({ start: Date.UTC(2026, 11, 22, 15, 59) / 1000 });
		await s.place.tick();
		s.down = noInternet;
		const names = () => s.view().lines.map((l) => l.name).join("+");
		assert.equal(names(), "Today+Tomorrow");
		assert.equal(s.view().days[0].name, "Wed");
		await s.pass(60);
		assert.equal(names(), "This evening+Tomorrow");
		await s.pass(4 * HOUR);
		assert.equal(names(), "Tonight+Tomorrow");
		await s.pass(3 * HOUR);
		assert.equal(names(), "Tonight+Today");
		assert.equal(s.view().days[0].name, "Thu");
		await s.pass(4 * HOUR);
		assert.equal(names(), "Today+Tomorrow");
	},
	async "places in other time zones" () {
		for (const [timezone, lat, lon, minutes] of [["Asia/Tokyo", 35.68, 139.69, "00"], ["Asia/Kolkata", 28.61, 77.21, "30"], ["America/New_York", 40.71, -74.01, "00"], ["Pacific/Auckland", -36.85, 174.76, "00"]]) {
			const s = setup({ timezone, lat, lon });
			await s.place.tick();
			const v = s.view();
			assert.equal(v.state, "ok", timezone);
			assert(s.place.snapshot().answered.includes("wttr"), timezone);
			assert(v.hours.every((h) => h.time.endsWith(`:${minutes}`)), timezone);
			assert(v.days.length >= 5, `${timezone} ${v.days.length} days`);
			assert.equal(v.lines.length, 2, timezone);
			assert(!v.lines.some((l) => (/24:30|00:30/).test(l.temp)), `${timezone} ${v.lines.map((l) => l.temp)}`);
		}
	},
	async "weeks without a reload, a clock change and a wrong clock at boot" () {
		const s = setup({ start: Date.UTC(2027, 2, 27, 20) / 1000 });
		await s.place.tick();
		await s.pass(36 * HOUR, 600);
		assert.equal(s.view().state, "ok");
		assert.equal(s.view().lines.length, 2);
		// The Pi has no battery clock: it starts in the past and jumps when it finds the time.
		const old = setup({ start: START - 40 * 86400 });
		old.down = noInternet;
		await old.place.tick();
		old.now = START;
		old.down = () => false;
		await old.pass(120, 20);
		assert.equal(old.view().state, "ok");
	},
	async "a dead source keeps its vote for 3 hours after it should have been refreshed" () {
		const s = setup();
		await s.place.tick();
		s.down = (u) => u.includes("models=gfs025") || u.includes("brightsky");
		const silent = () => s.place.snapshot().silent.join();
		await s.pass(3 * HOUR + 20 * 60);
		assert.equal(silent(), "");
		await s.pass(40 * 60);
		assert.equal(silent(), "brightsky");
		await s.pass(50 * 60);
		assert.equal(silent(), "brightsky");
		await s.pass(40 * 60);
		assert.equal(silent(), "brightsky,ens:gfs025");
	},
	async "guide 3.4: last answer at 12:00, counts until 15:30" () {
		const s = setup({ start: Date.UTC(2026, 11, 22, 11) / 1000 });
		await s.place.tick();
		s.down = (u) => u.includes("brightsky");
		const counts = () => s.place.snapshot().answered.includes("brightsky");
		await s.pass(3.5 * HOUR);
		assert(counts(), "15:30");
		const { changes } = s;
		await s.pass(60);
		assert(!counts(), "15:31");
		assert(s.changes > changes, "and the screen is drawn again");
	},
	async "SMHI, FMI and NWS: outside their area not asked and not missed" () {
		for (const [lat, lon, timezone, inside] of [[52.23, 21.01, "Europe/Warsaw", "smhi,fmi"], [40.71, -74.01, "America/New_York", "nws"], [-36.85, 174.76, "Pacific/Auckland", ""], [50.5, 19, "Europe/Warsaw", "smhi"]]) {
			const s = setup({ lat, lon, timezone });
			s.down = (u) => (/smhi|fmi|weather\.gov/).test(u) && reply(503, "busy");
			await s.place.tick();
			assert.equal(s.place.snapshot().silent.join(), inside, timezone);
			const hosts = new Set(s.seen.map((x) => new URL(x.url).hostname));
			const asked = [["smhi", "opendata-download-metfcst.smhi.se"], ["fmi", "opendata.fmi.fi"], ["nws", "api.weather.gov"]].filter(([, h]) => hosts.has(h)).map(([id]) => id);
			assert.equal(asked.join(), inside, timezone);
		}
	},
	async "random words change at most every 30 minutes, also after a restart" () {
		const s = setup();
		const seen = [];
		await s.place.tick();
		for (let i = 0; i < 360; i++) {
			await s.pass(60, 20);
			const { dice } = s.place.snapshot();
			if (seen[seen.length - 1] !== dice) seen.push(dice);
		}
		assert(seen.length >= 5, `${seen.length} times in 6 hours`);
		seen.slice(1).forEach((t, i) => assert(t - seen[i] >= 1800, `${t - seen[i]} s`));
		const again = setup({ file: s.file, start: s.now });
		assert.equal(again.place.snapshot().dice, s.place.snapshot().dice);
	},
	async "snow gets a scarf, rain tomorrow an umbrella, through the whole calculation" () {
		const mood = async (weather) => {
			const s = setup({ weather });
			await s.place.tick();
			return s.view({ moe: true, name: "X" }).mood.text;
		};
		assert.match(await mood((t) => ({ ...calm(t), temp: -4, feels: -7, mm: 0.5, code: 73 })), /scarf/);
		assert.match(await mood((t) => ({ ...calm(t), feels: 12, mm: t >= START + 20 * HOUR ? 1 : 0, code: t >= START + 20 * HOUR ? 61 : 3 })), /^take umbrella-chan with you ☂$/);
	},
	async "the words for wind, sun and rain in the hours" () {
		const s = setup({ weather: (t) => ({ ...calm(t), wind: t === START - START % HOUR + 5 * HOUR ? 40 : 18, mm: 2, code: 61 }) });
		await s.place.tick();
		const [en, pl] = [s.view(), s.view({ lang: "pl" })];
		assert.match(en.wind.text, /^wind 1\d km\/h, max [34]\d km\/h in 24 h$/);
		assert.match(pl.wind.text, /^wiatr 1\d km\/h, maks\. [34]\d km\/h w 24 h$/);
		assert.match(pl.sun.map((x) => x.text).join(), /^zachód słońca \d\d:\d\d,wschód słońca \d\d:\d\d$/);
		assert.equal(en.hours[0].rain, "rain 10 of 10");
		assert.equal(pl.hours[0].rain, "deszcz 10 z 10");
	},
	async "a failed ensemble is asked again after 30 minutes, not after 2 hours" () {
		const s = setup();
		s.down = (u) => u.includes("models=gfs025");
		await s.place.tick();
		assert(s.place.snapshot().silent.includes("ens:gfs025"));
		s.down = () => false;
		await s.pass(31 * 60);
		assert(!s.place.snapshot().silent.includes("ens:gfs025"));
		assert.equal(s.seen.filter((x) => x.url.includes("models=icon_seamless")).length, 1);
	},
	async "moe: off changes no word, on stays the same between refreshes, rabbis come and go" () {
		const s = setup();
		await s.place.tick();
		const plain = s.view({ lang: "pl" });
		assert.equal(plain.now.conf.words, "eksperci mniej więcej zgodni");
		assert.equal(plain.mood, undefined);
		const a = JSON.stringify(s.view({ lang: "pl", moe: true, name: "X" }));
		s.now += 900;
		assert.equal(JSON.stringify(s.view({ lang: "pl", moe: true, name: "X" })), a);
		const seen = Array.from({ length: 200 }, (x, i) => rabbis("eksperci zgodni", `${i * 3600}`));
		const rabbi = seen.filter((x) => x === "rabini zgodni").length;
		assert(rabbi > 70 && rabbi < 130, `${rabbi} of 200`);
		// The real seeds: refreshes that follow each other must not all land on the same side.
		const real = Array.from({ length: 200 }, (x, i) => decorate({ lang: "pl", now: { conf: { level: "high", words: "eksperci zgodni" } }, warning: "" }, { kind: "cloudy", night: false, feels: 5, wet24: 0, snow24: 0 }, 12, `${START + i * 1800}|Szczecin`).now.conf.words);
		const many = real.filter((x) => x === "rabini zgodni").length;
		assert(many > 70 && many < 130, `${many} of 200`);
		assert.equal(rabbis("ekspertyzy", "1"), "ekspertyzy");
		assert.deepEqual([...new Set(Array.from({ length: 50 }, (x, i) => rabbis("Eksperci", `${i}`)))].sort(), ["Eksperci", "Rabini"]);
		for (const lang of ["en", "pl"]) for (const [mood, texts] of Object.entries(MOOD[lang])) for (const t of [...texts, ...MOOD_FACE[mood]]) assert(!(/\p{Emoji_Presentation}/u).test(t), t);
	},
	async "config: one clear line" () {
		assert.equal(check({}, "en").error, "MMM-weathermoe: please set lat, lon, timezone, contact in config.js");
		assert.equal(check({ lat: 1, lon: 2, timezone: "Mars/Base", contact: "x" }, "pl").error, "MMM-weathermoe: ustaw timezone w config.js");
		const ok = check({ lat: "52.23456", lon: 0, timezone: "UTC", contact: "a\r\nb", days: 9 }, "de");
		assert.deepEqual([ok.place.lat, ok.options.lang, ok.options.days, ok.place.userAgent], [52.235, "en", 6, "MMM-weathermoe/1.0 (ab)"]);
	}
};

(async () => {
	let failed = 0;
	await Promise.all(Object.entries(TESTS).map(async ([name, run]) => {
		try {
			await run();
			console.log(`ok   ${name}`);
		} catch (e) {
			failed++;
			console.log(`FAIL ${name}\n     ${e.stack.split("\n").slice(0, 6).join("\n     ")}`);
		}
	}));
	fs.rmSync(dir, { recursive: true, force: true });
	console.log(`${Object.keys(TESTS).length - failed} passed, ${failed} failed`);
	process.exitCode = failed ? 1 : 0;
})();
