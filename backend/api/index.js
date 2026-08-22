// Vercel's function entry point.
//
// Plain CommonJS on purpose. @vercel/node compiles TypeScript with esbuild,
// which does not implement emitDecoratorMetadata — and Nest's dependency
// injection is built entirely on that metadata, so a TypeScript entry point
// here compiles cleanly and then fails at runtime with unresolvable
// dependencies. Pointing at the output of `nest build`, which tsc produced
// with the metadata intact, avoids the whole problem.
//
// vercel.json ships dist/ and generated/ alongside this file.
require('reflect-metadata');

const handler = require('../dist/src/serverless').default;

module.exports = handler;
