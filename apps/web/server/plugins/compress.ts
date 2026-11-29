import { compressResponse } from '../utils/compress'

/** Compresses rendered pages and API JSON for browsers that accept it (`utils/compress.ts`). */
export default defineNitroPlugin((nitro) => {
  nitro.hooks.hook('beforeResponse', (event, response) => compressResponse(event, response))
})
