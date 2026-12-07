/**
 * In-memory stand-in for an aio-lib-db collection. Like the real database, attempt_id is only
 * unique once a unique index on it has been created (pass uniqueIndex: true to start with one).
 */
export function fakeHistory({ failOpen = false, failInsert = null, failIndex = null, uniqueIndex = false } = {}) {
  const docs = [];
  const matches = (doc, filter) => Object.entries(filter).every(([k, v]) => (v && typeof v === 'object' && '$lt' in v ? doc[k] < v.$lt : doc[k] === v));
  const dupError = () => Object.assign(new Error('E11000 duplicate key error'), { name: 'DbError', httpStatusCode: 409 });
  const indexes = [];
  const collection = {
    docs,
    indexes,
    async createIndex(spec, options = {}) {
      if (failIndex) throw failIndex;
      indexes.push({ spec, options });
      return Object.keys(spec).join('_');
    },
    async insertOne(doc) {
      if (failInsert) throw failInsert;
      const unique = uniqueIndex || indexes.some((i) => i.options.unique && 'attempt_id' in i.spec);
      if (unique && docs.some((d) => d.attempt_id === doc.attempt_id)) throw dupError();
      docs.push({ ...doc });
      return { insertedId: docs.length };
    },
    async updateOne(filter, update) {
      const doc = docs.find((d) => matches(d, filter));
      if (!doc) return { matchedCount: 0, modifiedCount: 0 };
      Object.assign(doc, update.$set ?? {});
      for (const [k, n] of Object.entries(update.$inc ?? {})) doc[k] = (doc[k] ?? 0) + n;
      return { matchedCount: 1, modifiedCount: 1 };
    },
    find(filter) {
      let result = docs.filter((d) => matches(d, filter));
      let projection = null;
      const cursor = {
        project(p) { projection = p; return cursor; },
        sort(spec) { const [[k, dir]] = Object.entries(spec); result = [...result].sort((a, b) => (a[k] < b[k] ? -dir : a[k] > b[k] ? dir : 0)); return cursor; },
        limit(n) { result = result.slice(0, n); return cursor; },
        async toArray() {
          if (!projection) return result;
          const keep = Object.keys(projection).filter((k) => projection[k]);
          return result.map((d) => Object.fromEntries(keep.map((k) => [k, d[k]])));
        },
      };
      return cursor;
    },
  };
  let closed = 0;
  const open = async () => {
    if (failOpen) throw Object.assign(new Error('db down'), { name: 'DbError' });
    return { collection, close: async () => { closed++; } };
  };
  return { open, collection, get closed() { return closed; } };
}

export const SECRET = 'test-secret-0123456789abcdef0123456789abcdef';
