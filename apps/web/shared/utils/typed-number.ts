/** A typed figure without its spaces, with a dot for the decimal comma and a plain minus: "−1 234,56" → "-1234.56". */
export const typedNumber = (text: string) => text.trim().replace(/\s/g, '').replace(',', '.').replace(/^−/, '-')

/** One comma before exactly three digits ("1,234"): thousands to some, three decimals to others, so it is never guessed. */
export const unclearComma = (text: string) => /^[+\-−]?[1-9]\d{0,2},\d{3}$/.test(text.trim().replace(/\s/g, ''))
