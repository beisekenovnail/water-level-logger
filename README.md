# Water level logger

Turns Solinst Levelogger and Barologger files into water depth, right in the browser.

**[Open it](https://beisekenovnail.github.io/water-level-logger/)** and drop your files. Nothing to install, and the files stay on your computer.

![Drop the logger and barometer files, zoom, download the CSV](docs/demo.gif)

1. Drop the logger file and the barometer file (`.xle` or `.csv`).
2. Drag on a chart to keep only the dates you need.
3. Click **Download CSV**.

No files at hand? Click **Try an example**.

## What you get

<img src="docs/screenshot.png" alt="Water depth, salinity and air pressure of the example creek" width="640">

| Column | How |
|---|---|
| Water depth | logger reading minus air pressure, interpolated to the logger times |
| Salinity | from conductivity and temperature (PSS-78), for LTC loggers |
| Water elevation or depth to water | after you type one level measured by hand |

**Salt water** corrects the depth for water density. Turn it off to get the plain difference. Times stay as recorded by the logger.

## Use the code

[`logger.js`](logger.js) has no dependencies and also runs in Node:

```js
const { read, decode, waterDepth } = require("./logger.js");
const load = (file) => read(decode(require("fs").readFileSync(file)), file);

const { depth, salinity } = waterDepth(load("example/creek.xle"), load("example/barometer.csv"));
```

Status: beta, works with Solinst files. Other logger brands: open an [issue](../../issues) and attach a sample file.

Made by [Nail Beisekenov](https://nailbeisekenov.com). [MIT license](LICENSE). Not affiliated with Solinst.
