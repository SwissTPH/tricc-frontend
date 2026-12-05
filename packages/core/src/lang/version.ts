import lang from '@tricc/lang/package.json' with { type: 'json' }

/** The tricc-lang version: the installed `@tricc/lang`, pinned exactly in `package.json`. */
export const LANG_VERSION: string = lang.version
