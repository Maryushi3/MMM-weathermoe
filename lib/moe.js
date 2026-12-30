"use strict";
// The cute side of weathermoe (guide, 7.7): rabbis, faces and one line of advice.
// No colour emoji and no U+A3FF: a Pi has no font for them. The dice are thrown at most every 30 minutes (place.js), so the mirror stays calm.

const { EPS } = require("./words");

// "Two rabbis, three opinions." Every form of "ekspert" is a coin flip.
const RABBI = {
	ekspert: "rabin", eksperta: "rabina", ekspertowi: "rabinowi", ekspertem: "rabinem", ekspercie: "rabinie",
	eksperci: "rabini", ekspertów: "rabinów", ekspertom: "rabinom", ekspertami: "rabinami", ekspertach: "rabinach"
};
const RABBI_RE = new RegExp(`(?<!\\p{L})(${Object.keys(RABBI).join("|")})(?!\\p{L})`, "giu");

const CONF_FACE = { high: "(๑•̀ㅂ•́)و✧", medium: "(・・?)", low: "(°ロ°;)", none: "" };
const FACES = {
	sunny: ["(☀ ᴗ ☀)✧", "ヽ(´▽`)/", "(≧◡≦) ♡"],
	fine: ["( ´ ▽ ` )ﾉ", "(｡•̀ᴗ-)✧"],
	night: ["(｡-ω-)zzZ ☾", "(∗ᵕ̈∗) ☾"]
};

const GREETING = {
	en: { night: "おやすみ oyasumi~ still up? ☾", morning: "おはよう ohayō~ ✧", day: "こんにちは konnichiwa~ ✿", evening: "こんばんは konbanwa~ ☆" },
	pl: { night: "おやすみ oyasumi~ jeszcze nie śpisz? ☾", morning: "おはよう ohayō~ ✧", day: "こんにちは konnichiwa~ ✿", evening: "こんばんは konbanwa~ ☆" }
};

const MOOD = {
	en: {
		storm: ["kaminari-sama is grumpy, stay inside if you can"],
		wet: ["take umbrella-chan with you ☂"],
		split: ["umbrella-chan just in case? the experts can't agree", "Schrödinger's rain: take the umbrella just in case"],
		drizzle: ["drizzle-kun might drop by, nothing serious"],
		freezing: ["samui~ it's freezing, scarf + gloves"],
		chilly: ["a bit samui, bring a jacket"],
		hot: ["atsui~ drink water and find shade"],
		night: ["the experts are calm tonight"],
		sunny: ["sunshine mode, yay~"],
		fine: ["no umbrella needed, yatta~"]
	},
	pl: {
		storm: ["kaminari-sama się gniewa, lepiej zostań pod dachem"],
		wet: ["zabierz ze sobą parasolkę-chan ☂"],
		split: ["parasolka-chan na wszelki wypadek? eksperci nie są zgodni", "pogoda jak humory teściowej: parasolka-chan na wszelki wypadek"],
		drizzle: ["mżawka-kun może wpaść z wizytą, nic groźnego"],
		freezing: ["samui~ mróz aż trzeszczy, szalik i rękawiczki"],
		chilly: ["trochę samui, weź kurtkę"],
		hot: ["atsui~ pij wodę i szukaj cienia"],
		night: ["w nocy eksperci są spokojni"],
		sunny: ["tryb słońca, jej~"],
		fine: ["parasol niepotrzebny, yatta~"]
	}
};
const MOOD_FACE = {
	storm: ["(ﾟДﾟ;)"], wet: ["(｡•̀ᴗ-)✧"], split: ["(・_・;)"], drizzle: ["(￣ー￣)"], freezing: ["(>_<)"], chilly: ["( ˘ ³˘)"], hot: ["(´Д`;)"], ...FACES
};

/** With the chart the line says what to take for the next 12 hours. [umbrella][clothes] */
const TAKE = {
	en: {
		sure: { none: "take umbrella-chan ☂", jacket: "take umbrella-chan and a jacket ☂", scarf: "take umbrella-chan, scarf and gloves ☂" },
		maybe: { none: "take umbrella-chan just in case ☂", jacket: "take a jacket, maybe umbrella-chan too ☂", scarf: "take scarf and gloves, maybe umbrella-chan ☂" }
	},
	pl: {
		sure: { none: "weź parasolkę-chan ☂", jacket: "weź parasolkę-chan i kurtkę ☂", scarf: "weź parasolkę-chan, szalik i rękawiczki ☂" },
		maybe: { none: "weź parasolkę-chan na wszelki wypadek ☂", jacket: "weź kurtkę, może też parasolkę-chan ☂", scarf: "weź szalik i rękawiczki, może parasolkę-chan ☂" }
	}
};

/** { mood, text }. Without a text the mood picks one of its own. */
function takeOf (sky, lang) {
	const { wet, snow, feels } = sky.ahead;
	if (sky.kind === "storm") return { mood: "storm" };
	const clothes = feels === null || feels >= 8 ? "none" : feels <= 0 ? "scarf" : "jacket";
	const umbrella = (snow || 0) >= 0.5 - EPS || wet < 0.4 - EPS ? null : wet >= 0.7 - EPS ? "sure" : "maybe";
	if (umbrella) return { mood: umbrella === "sure" ? "wet" : "split", text: TAKE[lang][umbrella][clothes] };
	if (clothes !== "none") return { mood: clothes === "scarf" ? "freezing" : "chilly" };
	return { mood: moodOf({ ...sky, wet24: wet, snow24: snow }) };
}

/** The same seed always gives the same number from 0 to 1. */
function chance (seed) {
	let h = 2166136261;
	for (const c of seed) h = Math.imul(h ^ c.codePointAt(0), 16777619);
	h = Math.imul(h ^ (h >>> 15), 2246822507);
	h = Math.imul(h ^ (h >>> 13), 3266489909);
	return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const pick = (list, seed) => list[Math.floor(chance(seed) * list.length)];

function rabbis (text, seed) {
	return text.replace(RABBI_RE, (word, x, at) => {
		if (chance(`${seed}|rabbi|${at}`) >= 0.5) return word;
		const rabbi = RABBI[word.toLowerCase()];
		return word[0] === word[0].toUpperCase() ? rabbi[0].toUpperCase() + rabbi.slice(1) : rabbi;
	});
}

/** wet24: the wettest of the next 24 hours, snow24: the snow of that hour. Snow needs a scarf, not an umbrella. */
function moodOf ({ kind, night, feels, wet24, snow24 }) {
	const rain = (snow24 || 0) < 0.5 - EPS;
	if (kind === "storm") return "storm";
	if (rain && wet24 >= 0.7 - EPS) return "wet";
	if (rain && wet24 >= 0.4 - EPS) return "split";
	if (kind === "drizzle") return "drizzle";
	if (feels !== null) {
		if (feels <= 0) return "freezing";
		if (feels < 8) return "chilly";
		if (feels >= 28) return "hot";
	}
	if (night) return "night";
	return kind === "sunny" ? "sunny" : "fine";
}

/** Adds the cute side to a finished screen. sky: see moodOf. */
function decorate (view, sky, localHour, seed) {
	const { lang } = view;
	const { mood, text } = sky.ahead ? takeOf(sky, lang) : { mood: moodOf(sky) };
	view.greeting = GREETING[lang][localHour < 5 ? "night" : localHour < 11 ? "morning" : localHour < 18 ? "day" : "evening"];
	view.now.conf.face = CONF_FACE[view.now.conf.level];
	view.now.conf.words = rabbis(view.now.conf.words, `${seed}|conf`);
	view.warning = rabbis(view.warning, `${seed}|warning`);
	view.mood = { text: text || rabbis(pick(MOOD[lang][mood], `${seed}|text`), `${seed}|mood`), face: pick(MOOD_FACE[mood], `${seed}|face`) };
	return view;
}

module.exports = { decorate, moodOf, takeOf, rabbis, MOOD, MOOD_FACE };
