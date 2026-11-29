# Kraken price archive (crypto prices)

Not an account import: daily crypto prices for valuing holdings you enter yourself (e.g. month-end token
quantities in a crypto account in components mode).

## Download

Kraken publishes free historical OHLCVT archives per trading pair on its support site ("Downloadable
historical OHLCVT data"). Download the archive and pick the daily file for your pair, e.g. `XBTEUR_1440.csv`
(BTC in EUR, 1440-minute candles). Prefer a pair quoted in your base currency or one with exchange rates.

## Import

There is no button for this yet. Send the file to the API from the machine running Watchfloor (adjust the
origin to yours):

```sh
node -e "const fs=require('fs');const f=process.argv[1];process.stdout.write(JSON.stringify({fileName:require('path').basename(f),content:fs.readFileSync(f).toString('base64')}))" XBTEUR_1440.csv > kraken.json
curl -X POST -H 'Content-Type: application/json' -H 'Origin: http://localhost:3000' \
  --data @kraken.json http://localhost:3000/api/jobs/kraken
```

The base asset (BTC, ETH, ...) is matched to your crypto instruments by symbol; one is created if none
exists. Daily closes are stored with provider `kraken`; re-importing inserts nothing twice.
