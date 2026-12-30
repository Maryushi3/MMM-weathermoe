/* global Module */

Module.register("MMM-weathermoe", {
	requiresVersion: "2.28.0",

	defaults: {
		lat: null, // required
		lon: null, // required
		timezone: "", // required, "Europe/Warsaw"
		contact: "", // required, a page or address for the User-Agent
		name: "", // name of the place
		language: null, // "en" or "pl", null = the mirror's
		windUnit: "kmh", // "kmh", "ms", "mph" or "kn"
		days: 5, // 1 to 6
		layout: "auto", // "auto", "narrow" or "wide"
		width: 300, // px, narrow layout only
		showHours: false,
		hours: 6, // 1 to 12
		showWind: false,
		showSun: false,
		showChart: false, // a chart in place of the sentences about today and tomorrow, narrow layout only
		compact: false, // one row per day line and day, wide layout only
		flatIcons: false, // true draws the icons in the text colour, for coloured backgrounds
		moe: true, // faces, rabbis and one line of advice
		fadeSpeed: 1000
	},

	start () {
		this.view = null;
		this.version = "";
		// Text is measured (see fit), so the mirror's fonts have to be there first. Never wait long for them.
		const fonts = [300, 400].map((weight) => document.fonts.load(`${weight} 20px "Roboto Condensed"`, "aś°"));
		Promise.race([Promise.allSettled(fonts), new Promise((done) => setTimeout(done, 8000))]).then(() => {
			this.ready = true;
			this.hello();
		});
		// Repeated, so that a restarted server or a lost message heals by itself.
		setInterval(() => this.hello(), 30000);
		setInterval(() => this.updateClock(), 5000);
	},

	getStyles () {
		return [this.file("MMM-weathermoe.css")];
	},

	hello () {
		if (!this.ready) return;
		const { lat, lon, timezone, contact, name, language, windUnit, days, showHours, hours, showWind, showSun, moe } = this.config;
		const compact = this.isCompact();
		const showChart = this.config.showChart && !this.isWide();
		this.sendSocketNotification("WEATHERMOE_HELLO", {
			id: this.identifier,
			have: this.version,
			language: config.language,
			config: { lat, lon, timezone, contact, name, language, windUnit, days, showHours, hours, showWind, showSun, moe, compact, showChart }
		});
	},

	socketNotificationReceived (notification, payload) {
		if (!this.ready || notification !== "WEATHERMOE_VIEW" || payload.id !== this.identifier || payload.version === this.version) return;
		this.version = payload.version;
		this.view = payload.view;
		this.updateDom(this.config.fadeSpeed);
	},

	isWide () {
		if (this.config.layout === "wide" || this.config.layout === "narrow") return this.config.layout === "wide";
		return !(/_(left|right)$/).test(this.data.position || "");
	},

	isCompact () {
		return this.config.compact && this.isWide();
	},

	/** The place's time, only when it differs from this screen's: "Tokyo 21:40". */
	placeTime () {
		const { timezone, lang } = this.view;
		if (!timezone) return "";
		const at = new Date(Date.now());
		const show = (timeZone) => new Intl.DateTimeFormat(lang, { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23", day: "numeric" }).format(at);
		if (show(timezone) === show(undefined)) return "";
		return new Intl.DateTimeFormat(lang, { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
	},

	updateClock () {
		const el = document.querySelector(`#${CSS.escape(this.identifier)} .wm-clock`);
		if (!el || !this.view) return;
		const time = this.placeTime();
		if (el.textContent !== time) el.textContent = time;
	},

	el (tag, classes, text) {
		const e = document.createElement(tag);
		if (classes) e.className = classes;
		if (text !== undefined) e.textContent = text;
		return e;
	},

	icon (name, classes = "") {
		if (this.config.flatIcons && !name.startsWith("conf-")) {
			const flat = this.el("span", `wm-icon wm-flat wm-i-${name} ${classes}`);
			flat.style.maskImage = `url("${this.file(`icons/${name}.svg`)}")`;
			return flat;
		}
		const e = this.el("img", `wm-icon ${classes}`);
		e.src = this.file(`icons/${name}.svg`);
		e.alt = "";
		return e;
	},

	getDom () {
		const { view } = this;
		const root = this.el("div", `wm ${this.isWide() ? "wm-wide" : "wm-narrow"} ${this.isCompact() ? "wm-compact" : ""}`);
		if (!this.isWide()) root.style.width = `${this.config.width}px`;
		if (!view) return root;

		if (view.title) {
			const head = this.el("header", "module-header wm-title", view.title);
			head.append(" ", this.el("span", "wm-clock", this.placeTime()));
			if (view.age) head.append(" ", this.el("span", "wm-age bright", `(${view.age})`));
			// Too long for the space that is left? Then it wraps into the hidden second line and is gone.
			if (view.greeting && !view.age) head.append(this.el("span", "wm-greeting", this.drawable(view.greeting)));
			root.append(head);
		}
		if (view.state !== "ok") {
			root.append(this.el("div", "wm-message small", view.message));
			return root;
		}
		const hours = view.hours && view.hours.length ? [this.hoursPart(view.hours)] : [];
		const days = view.days.length ? [this.daysPart(view.days)] : [];
		if (this.isWide()) {
			const top = this.el("div", "wm-top");
			top.append(this.nowPart(view), this.linesPart(view));
			root.append(top, ...hours, ...days);
		} else if (view.chart) {
			// The answers first: what it is like, what to take, when it rains. The details stand below the chart.
			root.classList.add("wm-charted");
			const now = this.nowPart(view);
			const details = [...now.children].slice(2);
			root.append(now);
			if (view.mood) root.append(this.takePart(view.mood));
			root.append(this.chartPart(view.chart), ...details, ...hours, ...days);
		} else {
			// In the order of time: now, today, tomorrow, the days after. The space kept free for long sentences goes below everything.
			const lines = this.linesPart(view);
			const spare = this.el("div", "wm-spare");
			spare.style.height = `${this.spare}px`;
			root.append(this.nowPart(view), ...hours, lines, ...days, spare);
		}
		if (view.warning) root.append(this.el("div", `wm-warning small bright ${this.isSlim() ? "wm-slim" : ""}`, view.warning));
		return root;
	},

	nowPart (view) {
		const { now } = view;
		const part = this.el("div", "wm-now");
		const big = this.el("div", "wm-big");
		big.append(this.icon(now.icon), this.el("span", "wm-temp large light bright", now.temp), this.feelsPart(now.feels));
		const conf = this.el("div", "wm-conf small");
		conf.append(this.el("span", "wm-period dimmed", now.period), " ", this.icon(`conf-${now.conf.level}`, "wm-shape"), " ", now.conf.words);
		if (now.conf.face) conf.append(this.el("span", "wm-face", this.drawable(now.conf.face)));
		part.append(big, this.el("div", "wm-sky small bright", now.sky), conf);
		if (this.config.showWind) part.append(this.extras(view.wind ? [{ ...view.wind, text: this.isSlim() || this.isCompact() ? view.wind.short : view.wind.text }] : []));
		if (this.config.showSun) part.append(this.extras(view.sun || [], this.isWide() || this.config.width >= 365));
		return part;
	},

	/** One row of wind or sun. In a narrow column the two sun times have no room for icons. */
	extras (list, icons = true) {
		const row = this.el("div", `wm-extras small ${icons ? "" : "wm-noicons"} ${!icons && this.isSlim() ? "wm-slim" : ""}`);
		for (const x of list) {
			const item = this.el("span", "wm-extra");
			if (icons) item.append(this.icon(x.icon, "wm-small"), " ");
			item.append(x.text);
			row.append(item);
		}
		return row;
	},

	isSlim () {
		return !this.isWide() && this.config.width < 320;
	},

	/** The text, or nothing when a character in it has no font here and would be an empty box. With `keep` only that character goes. */
	drawable (text, keep = false) {
		this.glyphs = this.glyphs || new Map();
		const paint = (c) => {
			const canvas = document.createElement("canvas");
			canvas.width = canvas.height = 24;
			const g = canvas.getContext("2d");
			g.font = "16px 'Roboto Condensed', sans-serif";
			g.fillText(c, 4, 18);
			return canvas.toDataURL();
		};
		for (const c of new Set(text)) {
			if (c.codePointAt(0) < 0x250 || (/\p{M}/u).test(c)) continue;
			if (!this.glyphs.has(c)) this.glyphs.set(c, paint(c) !== paint("\u{10FFFD}"));
			if (!this.glyphs.get(c)) {
				if (!keep) return "";
				text = text.replaceAll(c, "");
			}
		}
		return text;
	},

	/** The number big, its words small above it. */
	feelsPart (text) {
		const part = this.el("div", "wm-feels");
		const number = (/-?\d+°/).exec(text);
		if (number) part.append(this.el("div", "small", text.replace(number[0], "").trim()), this.el("div", "wm-feelstemp medium bright", number[0]));
		return part;
	},

	/** "rain from 15:00, about 2 mm (9 of 10 forecasts)" as short pieces. A line only breaks between them. */
	pieces (text, first) {
		return text.split(/, | (?=\()/).filter(Boolean).map((piece, i) => this.el("span", `wm-piece ${i ? "" : first}`, piece.replace(/^\(|\)$/g, "")));
	},

	linesPart (view) {
		const part = this.el("div", "wm-lines small");
		// Wide enough for two pieces side by side? Then fewer rows have to be kept free.
		// Slim with both extra rows above: one row less here keeps the module short, a long text gets smaller instead.
		const rows = this.config.width >= 340 ? 6 : this.config.showWind && this.config.showSun ? 7 : 8;
		part.style.setProperty("--wm-rows", rows + (view.mood ? 1 : 0));
		// The advice is about the current weather, so it stands right under it (guide, 7.7).
		if (view.mood) {
			const mood = this.el("div", "wm-mood dimmed");
			// Word by word, so that "umbrella-chan" does not break at its hyphen.
			for (const word of this.drawable(view.mood.text, true).split(" ")) mood.append(this.el("span", "wm-word", word), " ");
			mood.append(this.el("span", "wm-face", this.drawable(view.mood.face)));
			part.append(mood);
		}
		for (const l of view.lines) {
			const line = this.el("div", "wm-line");
			const pieces = this.el("div", "wm-pieces");
			if (!this.isWide()) pieces.append(this.el("span", "wm-name bright", l.name));
			else line.append(this.el("span", "wm-name bright", l.name));
			pieces.append(...this.pieces(l.temp, ""));
			const rain = this.isCompact() ? pieces : this.el("div", "wm-pieces");
			rain.append(...this.pieces(l.rain, "bright"));
			line.append(...new Set([pieces, rain]));
			part.append(line);
		}
		if (!this.isWide()) this.fit(part);
		return part;
	},

	/** The space for the sentences is fixed. An unusually long one gets smaller letters, and what a short one leaves free goes to the end of the module, so nothing below moves. */
	fit (part) {
		const outer = this.el("div", "MMM-weathermoe");
		const inner = this.el("div", "wm wm-narrow");
		outer.style.cssText = "position:absolute;visibility:hidden;left:0;top:0";
		inner.style.width = `${this.config.width}px`;
		inner.append(part);
		outer.append(inner);
		document.body.append(outer);
		for (const size of [1, 0.93, 0.86, 0.8, 0.74, 0.68]) {
			part.style.setProperty("--wm-fit", size);
			if (part.scrollHeight <= part.clientHeight) break;
		}
		const reserved = part.clientHeight;
		part.style.height = "auto";
		part.style.maxHeight = `${reserved}px`;
		this.spare = Math.max(0, reserved - part.clientHeight);
		part.remove();
		outer.remove();
	},

	/** One line. Too long for the column? Then the letters get smaller, and at last the face goes. */
	takePart ({ text, face }) {
		const part = this.el("div", "wm-take small");
		part.append(this.drawable(text, true), " ", this.el("span", "wm-face", this.drawable(face)));
		const outer = this.el("div", "MMM-weathermoe");
		outer.style.cssText = `position:absolute;visibility:hidden;left:0;top:0;width:${this.config.width}px`;
		outer.append(part);
		document.body.append(outer);
		for (const size of [1, 0.95, 0.9, 0.85, 0.8]) {
			part.style.setProperty("--wm-fit", size);
			if (part.scrollWidth <= part.clientWidth) break;
		}
		if (part.scrollWidth > part.clientWidth) part.querySelector(".wm-face").remove();
		part.remove();
		outer.remove();
		return part;
	},

	/** The temperature as a line, below it a stroke for every hour, as high as rain is likely. */
	chartPart ({ hours, today, sums }) {
		const svg = (tag, attributes, text) => {
			const e = document.createElementNS("http://www.w3.org/2000/svg", tag);
			for (const [k, v] of Object.entries(attributes)) e.setAttribute(k, v);
			if (text !== undefined) e.textContent = text;
			return e;
		};
		const { width } = this.config;
		const [top, tall, base, height] = [20, 26, 86, 108];
		const step = width / hours.length;
		const x = (i) => (i + 0.5) * step;
		const temps = hours.map((h) => h.temp);
		const high = Math.max(...temps);
		const y = (i) => top + (high - temps[i]) / Math.max(high - Math.min(...temps), 3) * tall;
		const root = svg("svg", { width, height, viewBox: `0 0 ${width} ${height}` });
		// Labels keep their distance, the first ones win.
		const label = (taken, distance, at, i, cls, text) => {
			const middle = Math.min(width - 10, Math.max(10, x(i)));
			if (taken.some((other) => Math.abs(other - middle) < distance)) return;
			taken.push(middle);
			root.append(svg("text", { x: middle, y: at, class: cls }, text));
		};

		if (today < hours.length) root.append(svg("line", { x1: today * step, x2: today * step, y1: y(today) + 7, y2: base + 2, class: "wm-midnight" }));
		hours.forEach(({ wet, expected, snow }, i) => {
			if (wet >= 0.08) root.append(svg("line", { x1: x(i), x2: x(i), y1: base - 2, y2: base - 2 - wet * 28, class: `wm-stroke ${expected ? "wm-expected" : ""} ${snow ? "wm-snowy" : ""}` }));
		});
		let path = `M${x(0)},${y(0)}`;
		const clamp = (i) => Math.min(hours.length - 1, Math.max(0, i));
		for (let i = 0; i < hours.length - 1; i++) {
			const [a, b, c, d] = [i - 1, i, i + 1, i + 2].map(clamp);
			path += `C${x(b) + (x(c) - x(a)) / 6},${y(b) + (y(c) - y(a)) / 6} ${x(c) - (x(d) - x(b)) / 6},${y(c) - (y(d) - y(b)) / 6} ${x(c)},${y(c)}`;
		}
		root.append(svg("path", { d: path, class: "wm-curve" }), svg("circle", { cx: x(0), cy: y(0), r: 3, class: "wm-dot" }));

		const clock = [];
		hours.forEach((h, i) => i && h.expected !== hours[i - 1].expected && label(clock, 22, height - 4, i, "wm-change", h.hour));
		hours.forEach((h, i) => h.hour % 6 === 0 && label(clock, 22, height - 4, i, "wm-hourmark", h.hour));
		const degrees = [];
		const extreme = (from, to, better) => {
			let best = from;
			for (let i = from; i < to; i++) if (better(temps[i], temps[best])) best = i;
			return best;
		};
		const mark = (i) => label(degrees, 34, y(i) - 7, i, "wm-degrees", `${Math.round(temps[i]) || 0}°`);
		const warmer = (a, b) => a > b;
		const colder = (a, b) => a < b;
		for (const i of [extreme(0, today, warmer), extreme(0, today, colder)]) if (Math.abs(Math.round(temps[i]) - Math.round(temps[0])) >= 2) mark(i);
		if (today < hours.length) [warmer, colder].forEach((better) => mark(extreme(today, hours.length, better)));

		const part = this.el("div", "wm-chart");
		const row = this.el("div", "wm-sums");
		for (const { name, amount, count } of sums) {
			const item = this.el("span", "", `${name} `);
			if (amount) item.append(this.el("span", "wm-amount", amount));
			item.append(amount && count ? `, ${count}` : count);
			row.append(item);
		}
		part.append(root, row);
		return part;
	},

	daysPart (days) {
		const part = this.el("div", "wm-days small");
		for (const d of days) {
			const day = this.el("div", "wm-day");
			day.append(
				this.el("span", "wm-dayname", d.name),
				this.icon(d.icon),
				this.el("span", "wm-low", d.low),
				this.el("span", "wm-high bright", d.high),
				this.icon(`conf-${d.level}`, "wm-shape")
			);
			part.append(day);
		}
		return part;
	},

	hoursPart (hours) {
		const part = this.el("div", "wm-hours small");
		for (const h of hours) {
			const cell = this.el("div", "wm-hour");
			const rain = this.el("span", "wm-hourrain xsmall");
			rain.append(h.rain);
			cell.append(this.el("span", "wm-hourtime", h.time), this.icon(h.icon), this.el("span", "bright", h.temp), this.icon(`conf-${h.level}`, "wm-shape"), rain);
			part.append(cell);
		}
		return part;
	}
});
