// The offline page ships no ELK (D16.3): diagram layouts come precomputed.
// vite.export.config.ts points `elkjs/lib/elk.bundled.js` here.
export default class NoElk {
  layout(): Promise<never> {
    return Promise.reject(new Error("No layout engine in the offline page"));
  }
}
