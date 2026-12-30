"use strict";
// The last good answers of every source, on disk. Written to a second file first, so a power cut cannot break it.

const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const { promisify } = require("util");

const gzip = promisify(zlib.gzip);

/** Raise this when the meaning of anything saved changes. Files with another number are thrown away. */
const FORMAT = 2; // 2: the rain of wttr.in is mm per hour

const empty = () => ({ format: FORMAT, answers: {}, dead: {}, covers: {}, notBefore: {}, sun: { rise: [], set: [] } });

function load (file) {
	try {
		const data = JSON.parse(zlib.gunzipSync(fs.readFileSync(file)));
		if (data.format === FORMAT && data.answers && data.dead && data.covers && data.notBefore && data.sun) return data;
	} catch {
		// Missing or broken: start fresh.
	}
	return empty();
}

async function save (file, data) {
	const packed = await gzip(JSON.stringify(data));
	await fs.promises.mkdir(path.dirname(file), { recursive: true });
	await fs.promises.writeFile(`${file}.new`, packed);
	await fs.promises.rename(`${file}.new`, file);
}

module.exports = { FORMAT, empty, load, save };
