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

5. **Different nap count in the log**: when at least four fully logged days in the past week, and three in four of them, agree on another number, the app offers to switch. The parent decides.

Usual nap ranges combine [Nemours KidsHealth](https://www.nemours.org/kidshealth/parents/articles/naps.html), [Healthline](https://www.healthline.com/health/baby/when-do-babies-go-to-one-nap) and [The Bump](https://www.thebump.com/a/how-many-naps-do-babies-need), which do not fully agree: no set number under 4 months, 2 to 4 until 6 months, 2 to 3 until 9 months, 2 until 12 months, 1 to 2 until 18 months, then 1, with many children stopping between 3 and 5 years.

It is general information, not medical advice.

## Data

The log lives in the browser's `localStorage`. There is no account, server or sync, and Safari can clear it for sites left unused, so keep a copy with Child > Backup.
