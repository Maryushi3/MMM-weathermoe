# MMM-weathermoe

A [MagicMirror²](https://magicmirror.builders/) module that asks up to 27 free weather forecasts, shows the middle of them, and says in plain words how much they agree.

It follows the [weathermoe porting guide](https://weathermoe.pages.dev/porting), version 1.0 as of weathermoe v97, Standard level.

## What it shows

- **Now**: icon, temperature, sky, what it feels like, and how much the forecasts for the next 24 hours agree
- **Today (or this evening, tonight) and tomorrow**: where the temperature goes, and when, how surely and how much it rains
- **The next days**: icon, low, high and agreement
- **Only when needed**: the age of old data (from 3 hours), "no data" (from 24 hours), and a note when few forecasts answered
- **If you like**: the next hours, wind, sunrise and sunset

Agreement has a shape: ● experts agree, ◆ experts roughly agree, ▲ experts disagree. It is not a promise that the forecast is right.

The mirror needs no touch or keyboard. The faces need fonts with those characters. A face or greeting the mirror cannot draw is left out. Without internet the module keeps the last forecast, moves on with the clock, and recovers by itself.

## Install

You need MagicMirror² 2.28 or newer. There are no other dependencies and no API keys.

1. Put this folder into the `modules` folder of your MagicMirror, so that you have `MagicMirror/modules/MMM-weathermoe/MMM-weathermoe.js`.
2. Add this to the `modules` list in `config/config.js`, with your own place and contact:

```js
{
	module: "MMM-weathermoe",
	position: "top_right",
	config: {
		lat: 52.23,
		lon: 21.01,
		timezone: "Europe/Warsaw",
		name: "Warsaw",
		contact: "https://example.com/your-page"
	}
},
```

3. Restart MagicMirror.

## Options

| Option | Default | Meaning |
|---|---|---|
| `lat`, `lon` | none, **required** | The place in degrees. Rounded to 3 decimals (about 100 m) before anything is sent. |
| `timezone` | none, **required** | The place's time zone, like `"Europe/Warsaw"`. |
| `contact` | none, **required** | A web page or address where the weather services can reach you. It is sent to all of them in the User-Agent. |
| `name` | `""` | The name above the weather. Empty shows "Weather". |
| `language` | `null` | `"en"` or `"pl"`. `null` takes the mirror's language, and English when that is neither. |
| `windUnit` | `"kmh"` | `"kmh"`, `"ms"`, `"mph"` or `"kn"`. |
| `days` | `5` | How many days after today, 1 to 6. The forecast window ends there. |
| `layout` | `"auto"` | `"narrow"`, `"wide"`, or `"auto"`: narrow in the left and right regions, wide elsewhere. |
| `width` | `300` | Width of the narrow layout in pixels. 275 is about the least. |
| `showHours` | `false` | The next hours. |
| `hours` | `6` | How many, 1 to 12. |
| `showWind` | `false` | The wind now, and the strongest of the next 24 hours. |
| `showSun` | `false` | The next sunrise and sunset. |
| `showChart` | `false` | Narrow layout only: a chart of temperature and chance of rain for every hour until tomorrow's midnight, in place of the sentences about today and tomorrow. Strokes are blue from 4 of 10 forecasts on and dotted for snow. The line of advice (`moe`) then says what to take for the next 12 hours. |
| `compact` | `false` | For small screens, wide layout only: one row for today and one for tomorrow, without the temperature now, tomorrow's warmest hour and the number of forecasts. |
| `flatIcons` | `false` | `true` draws the icons in the text colour and without black fill, for coloured backgrounds. Each has a class like `wm-i-snow`, so `custom.css` can colour it. |
| `moe` | `true` | Little faces, a greeting, a cute line of advice, and in Polish now and then rabbis instead of experts. They change at most every 30 minutes. `false` keeps the plain words. |
| `fadeSpeed` | `1000` | Fade when something changes, in milliseconds. `0` is none. |

If the place is in another time zone than the mirror, its time stands next to its name.

## How it asks

- Forecasts every 30 minutes, ensembles every 2 hours (they only change every 6 to 12 hours), MET Norway never before its `Expires`.
- SMHI, FMI and the US National Weather Service only for places in their area.
- Several browsers or modules with the same place share the same requests. Two separate mirrors do not.
- The last answers are saved in `data/`, so a restart asks nobody again. You can delete that folder at any time.

## Tests

Plain node, nothing to install:

```sh
node test/run.js        # every test case of the guide except the Full level
node test/outages.js    # no internet, dead sources, midnight, time zones, with made-up weather
node test/chart.js      # the chart and its line of advice
node test/sources.js "https://example.com/your-page" 52.23 21.01 Europe/Warsaw   # real answers, each source against the others
```

## Data and credits

Forecast method and the cute texts: [weathermoe](https://weathermoe.pages.dev). The numbers on the mirror are calculated from the data of:

- [Open-Meteo](https://open-meteo.com/), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), free for non-commercial use only
- [MET Norway](https://www.met.no/en), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)
- [wttr.in](https://wttr.in/)
- [Bright Sky](https://brightsky.dev/) with data of the [DWD](https://www.dwd.de/)
- [SMHI](https://opendata.smhi.se/)
- [Finnish Meteorological Institute](https://en.ilmatieteenlaitos.fi/open-data)
- [US National Weather Service](https://www.weather.gov/documentation/services-web-api)

Please check their terms before you use the module for anything but your own mirror.

## Licence

The porting guide and its test cases (`test/cases-1.0.json`) are MIT licensed. The licence does not cover the weather data or the weathermoe app.

Copyright (c) 2026 Maryushi3

Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the
"Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish,
distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the
following conditions:

The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY
CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE
SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
