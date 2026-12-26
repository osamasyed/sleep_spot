# Napcast (sleep_spot)

A phone-friendly web app that forecasts a baby's next nap or bedtime. "Napcast" is a working name.

- **Today**: the next sleep, a live sleep timer (keeps running when the page is closed), the reasons behind the time, and the rest of the day.
- **Log**: every sleep by day. Add, edit, delete, undo.
- **Trends**: the last seven days against recommended sleep.
- **Child**: age, naps a day, usual wake-up and bedtime, backup.

## Run it

Needs Node 20 or newer. There is nothing to install and no build step.

```sh
npm start   # http://localhost:3000
npm test
```

Everything the browser needs is in `public/`, so any static host with HTTPS can serve it. Over HTTPS it also works offline and can be added to the home screen.

## How the forecast works

`public/predict.js` holds the logic as pure functions:

1. **Age** sets the shortest and longest wake window. Up to 12 months this smooths the [Cleveland Clinic table](https://health.clevelandclinic.org/wake-windows-by-age). Past 12 months, and for nap lengths and default nap counts, the numbers are our own estimates.
2. **Nap count** spaces the day between the usual wake-up and bedtime. Windows start shorter and end longer.
3. **The last logged wake-up** starts the clock. A nap under 40 minutes shortens the next window.
4. **The baby's own pattern** shifts windows by up to 25% once four naps have been logged with their previous wake-up.

It is general information, not medical advice.

## Data

The log lives in the browser's `localStorage`. There is no account, server or sync, and Safari can clear it for sites left unused, so keep a copy with Child > Backup.
