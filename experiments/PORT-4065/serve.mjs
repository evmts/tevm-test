import { serve } from './browser.mjs'

const { url } = await serve(undefined, Number(process.env.PORT ?? 4065))
console.log(`Documentation that runs: ${url}`)
