# Fedelta (savings account statement PDF)

Format id `fedelta-statement`. The layout, types and behaviour are those of [Froda](froda.md); the statement is
told apart by Fedelta's name in its footer.

## Export

In Fedelta's web bank: open the savings account → **Kontoutdrag**, pick the period and download the PDF.

## Quirks

- Fedelta's PDF splits some words with stray spaces (`K ontoutdrag`); they are read as written, so a row's text
  may show such a space.
- A statement without transactions gives the printed balance on the date it was created.
