import typescript from 'typescript'

/**
 * The TypeScript compiler, for tests that walk source files. Vitest puts a CommonJS package behind a
 * proxy and reads it again at every `ts.` in the importing file, which over millions of nodes costs more
 * than the parsing. Passing it through a module of our own reads the proxy once.
 */
export default typescript
