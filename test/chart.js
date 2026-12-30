"use strict";
// The chart and its line of advice, with made-up hours: node test/chart.js

const assert = require("node:assert");
const T = require("../lib/time");
const { chart, ahead } = require("../lib/chart");
const { takeOf } = require("../lib/moe");

const TZ = "Europe/Warsaw";
const at = (date, hour) => T.toUtc(TZ, date, hour);
/** wet: hours from the start -> share */
const rows = (start, wet = () => 0, { snow = 0, until = Infinity } = {}) => (t) => {
	const i = (t - start) / 3600;
	return { t, temp: i < until ? { p50: 5 + i / 10 } : null, precip: { share: wet(i), p50: wet(i) }, code: { snow } };
};
const TESTS = {
	"from now to tomorrow's midnight" () {
		const start = at("2026-12-30", 16);
		const c = chart(rows(start), start, TZ, "pl");
		assert.deepEqual([c.hours.length, c.today, c.hours[0].hour, c.hours.at(-1).hour], [32, 8, 16, 23]);
		assert.deepEqual(c.sums, [{ name: "dziś", amount: "sucho", count: "" }, { name: "jutro", amount: "sucho", count: "" }]);
	},
	"last hour of the day and first of the next" () {
		for (const [hour, length, today] of [[23, 25, 1], [0, 48, 24]]) {
			const start = at("2026-12-30", hour);
			const c = chart(rows(start), start, TZ, "en");
			assert.deepEqual([c.hours.length, c.today], [length, today]);
		}
	},
	"days of 23 and 25 hours" () {
		for (const [date, length] of [["2026-03-28", 47], ["2026-10-24", 49]]) {
			const start = at(date, 0);
			assert.equal(chart(rows(start), start, TZ, "en").hours.length, length);
		}
	},
	"rain counts from 4 of 10" () {
		const start = at("2026-12-30", 16);
		const c = chart(rows(start, (i) => [0.39, 0.4, 0.97][i] || 0), start, TZ, "pl");
		assert.deepEqual(c.hours.slice(0, 4).map((h) => h.expected), [false, true, true, false]);
		assert.deepEqual(c.sums[0], { name: "dziś", amount: "1.4 mm", count: "10 na 10" });
	},
	"a small chance has no amount" () {
		const start = at("2026-12-30", 16);
		assert.deepEqual(chart(rows(start, () => 0.2), start, TZ, "pl").sums[0], { name: "dziś", amount: "", count: "2 na 10" });
	},
	"stops where the forecasts stop" () {
		const start = at("2026-12-30", 16);
		const c = chart(rows(start, () => 0, { until: 5 }), start, TZ, "pl");
		assert.deepEqual([c.hours.length, c.today, c.sums.length], [5, 5, 1]);
	},
	"looks 12 hours ahead" () {
		const a = ahead(rows(0, (i) => (i === 12 ? 1 : i === 11 ? 0.5 : 0)), (t) => 9 - t / 3600, 0);
		assert.deepEqual([a.wet, a.feels], [0.5, -2]);
	},
	"what to take" () {
		const take = (wet, feels, snow = 0, kind = "cloud") => takeOf({ kind, night: false, feels: 12, ahead: { wet, snow, feels } }, "pl");
		assert.equal(take(0.8, 5).text, "weź parasolkę-chan i kurtkę ☂");
		assert.equal(take(0.8, 8).text, "weź parasolkę-chan ☂");
		assert.equal(take(0.5, 12).text, "weź parasolkę-chan na wszelki wypadek ☂");
		assert.equal(take(0.8, 0).text, "weź parasolkę-chan, szalik i rękawiczki ☂");
		assert.deepEqual(take(0.9, -3, 0.8), { mood: "freezing" });
		assert.deepEqual(take(0.1, 5), { mood: "chilly" });
		assert.deepEqual(take(0.1, 12), { mood: "fine" });
		assert.deepEqual(take(0.9, 5, 0, "storm"), { mood: "storm" });
		assert.equal(take(0.8, null).text, "weź parasolkę-chan ☂");
	}
};

let failed = 0;
for (const [name, test] of Object.entries(TESTS)) {
	try {
		test();
	} catch (e) {
		failed++;
		console.log(`FAIL ${name}\n     ${e.message}`);
	}
}
console.log(`chart: ${Object.keys(TESTS).length - failed} passed, ${failed} failed`);
process.exitCode = failed ? 1 : 0;
