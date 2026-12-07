// content/identifierMatcher.js
// Linear-time Aho-Corasick identifier matcher with case-folding, word-boundary checks,
// and leftmost-first / longest-match non-overlapping resolution.

const MULTI_EDGE_SENTINEL = -2;

function isWordCharCode(code) {
  return (
    (code >= 48 && code <= 57) || // 0-9
    (code >= 65 && code <= 90) || // A-Z
    (code >= 97 && code <= 122) || // a-z
    code === 95 // _
  );
}

function foldTextWithIndexMap(text) {
  const lower = text.toLowerCase();
  if (lower.length === text.length) {
    return { folded: lower, indexMap: null };
  }

  let folded = '';
  const indexMap = [];
  for (let i = 0; i < text.length; i++) {
    const piece = text[i].toLowerCase();
    folded += piece;
    for (let j = 0; j < piece.length; j++) {
      indexMap.push(i);
    }
  }
  indexMap.push(text.length);
  return { folded, indexMap };
}

export class IdentifierMatcher {
  constructor(items = []) {
    this._reset();
    this.build(items);
  }

  get size() {
    return this._items.length;
  }

  _reset() {
    this._items = [];
    this._patternLengths = new Int32Array(0);
    this._startsWithWord = new Uint8Array(0);
    this._endsWithWord = new Uint8Array(0);
    this._edgeChar = new Int32Array(0);
    this._edgeNext = new Int32Array(0);
    this._branchMaps = new Map();
    this._fail = new Int32Array(0);
    this._output = new Int32Array(0);
    this._dictLink = new Int32Array(0);
  }

  _getTransition(state, code) {
    const singleChar = this._edgeChar[state];
    if (singleChar === code) {
      return this._edgeNext[state];
    }
    if (singleChar === MULTI_EDGE_SENTINEL) {
      const next = this._branchMaps.get(state).get(code);
      return next !== undefined ? next : -1;
    }
    return -1;
  }

  /**
   * Compiles Collection Items with non-empty identifiers into an Aho-Corasick automaton.
   * First Collection Item wins on case-insensitive duplicate identifiers.
   */
  build(items) {
    this._reset();
    if (!Array.isArray(items) || items.length === 0) {
      return;
    }

    const seen = new Set();
    const patterns = [];
    const matchedItems = [];

    for (const item of items) {
      if (!item || typeof item.identifier !== 'string') continue;
      const trimmed = item.identifier.trim();
      if (trimmed.length === 0) continue;
      const lower = trimmed.toLowerCase();
      if (seen.has(lower)) continue;
      seen.add(lower);
      patterns.push(lower);
      matchedItems.push(item);
    }

    const patternCount = patterns.length;
    if (patternCount === 0) {
      return;
    }

    this._items = matchedItems;
    const patternLengths = new Int32Array(patternCount);
    const startsWithWord = new Uint8Array(patternCount);
    const endsWithWord = new Uint8Array(patternCount);

    // Dynamic arrays during trie construction, compacted into typed arrays once built.
    const edgeChar = [-1];
    const edgeNext = [-1];
    const output = [-1];
    const branchMaps = new Map();

    const getBuildTransition = (state, code) => {
      const singleChar = edgeChar[state];
      if (singleChar === code) return edgeNext[state];
      if (singleChar === MULTI_EDGE_SENTINEL) {
        const next = branchMaps.get(state).get(code);
        return next !== undefined ? next : -1;
      }
      return -1;
    };

    const setBuildTransition = (state, code, nextState) => {
      const singleChar = edgeChar[state];
      if (singleChar === -1) {
        edgeChar[state] = code;
        edgeNext[state] = nextState;
        return;
      }
      if (singleChar === MULTI_EDGE_SENTINEL) {
        branchMaps.get(state).set(code, nextState);
        return;
      }
      const map = new Map();
      map.set(singleChar, edgeNext[state]);
      map.set(code, nextState);
      branchMaps.set(state, map);
      edgeChar[state] = MULTI_EDGE_SENTINEL;
      edgeNext[state] = -1;
    };

    for (let pIdx = 0; pIdx < patternCount; pIdx++) {
      const pattern = patterns[pIdx];
      patternLengths[pIdx] = pattern.length;
      startsWithWord[pIdx] = isWordCharCode(pattern.charCodeAt(0)) ? 1 : 0;
      endsWithWord[pIdx] = isWordCharCode(pattern.charCodeAt(pattern.length - 1)) ? 1 : 0;

      let state = 0;
      for (let i = 0; i < pattern.length; i++) {
        const code = pattern.charCodeAt(i);
        let next = getBuildTransition(state, code);
        if (next === -1) {
          next = edgeChar.length;
          edgeChar.push(-1);
          edgeNext.push(-1);
          output.push(-1);
          setBuildTransition(state, code, next);
        }
        state = next;
      }
      output[state] = pIdx;
    }

    const nodeCount = edgeChar.length;
    const fail = new Int32Array(nodeCount);
    const dictLink = new Int32Array(nodeCount);
    dictLink.fill(-1);

    // BFS to compute failure links and dictionary suffix links.
    const queue = new Int32Array(nodeCount);
    let head = 0;
    let tail = 0;

    const rootSingleChar = edgeChar[0];
    if (rootSingleChar === MULTI_EDGE_SENTINEL) {
      for (const child of branchMaps.get(0).values()) {
        fail[child] = 0;
        queue[tail++] = child;
      }
    } else if (rootSingleChar !== -1) {
      const child = edgeNext[0];
      fail[child] = 0;
      queue[tail++] = child;
    }

    const linkChild = (parentFail, code, child) => {
      let f = parentFail;
      let target = getBuildTransition(f, code);
      while (f !== 0 && target === -1) {
        f = fail[f];
        target = getBuildTransition(f, code);
      }
      const failState = target !== -1 ? target : 0;
      fail[child] = failState;
      dictLink[child] = output[failState] !== -1 ? failState : dictLink[failState];
      queue[tail++] = child;
    };

    while (head < tail) {
      const u = queue[head++];
      const parentFail = fail[u];
      const singleChar = edgeChar[u];
      if (singleChar === MULTI_EDGE_SENTINEL) {
        for (const [code, child] of branchMaps.get(u)) {
          linkChild(parentFail, code, child);
        }
      } else if (singleChar !== -1) {
        linkChild(parentFail, singleChar, edgeNext[u]);
      }
    }

    this._patternLengths = patternLengths;
    this._startsWithWord = startsWithWord;
    this._endsWithWord = endsWithWord;
    this._edgeChar = Int32Array.from(edgeChar);
    this._edgeNext = Int32Array.from(edgeNext);
    this._branchMaps = branchMaps;
    this._fail = fail;
    this._output = Int32Array.from(output);
    this._dictLink = dictLink;
  }

  /**
   * Finds all non-overlapping Collection Item identifier matches in `text`
   * using leftmost-first, longest-match, word-boundary semantics.
   */
  findMatches(text) {
    if (this._items.length === 0 || typeof text !== 'string' || text.length === 0) {
      return [];
    }

    const { folded, indexMap } = foldTextWithIndexMap(text);
    const fail = this._fail;
    const output = this._output;
    const dictLink = this._dictLink;
    const patternLengths = this._patternLengths;
    const startsWithWord = this._startsWithWord;
    const endsWithWord = this._endsWithWord;
    const textLength = text.length;

    let state = 0;
    let candidates = null;

    for (let pos = 0; pos < folded.length; pos++) {
      const code = folded.charCodeAt(pos);
      let next = this._getTransition(state, code);
      while (state !== 0 && next === -1) {
        state = fail[state];
        next = this._getTransition(state, code);
      }
      state = next !== -1 ? next : 0;

      let matchNode = output[state] !== -1 ? state : dictLink[state];
      while (matchNode !== -1) {
        const pIdx = output[matchNode];
        const end = pos + 1;
        const start = end - patternLengths[pIdx];

        let origStart = start;
        let origEnd = end;
        let validMapping = true;

        if (indexMap !== null) {
          origStart = indexMap[start];
          origEnd = indexMap[end];
          if (
            origEnd <= origStart ||
            (start > 0 && indexMap[start - 1] === origStart) ||
            (end < folded.length && indexMap[end - 1] === origEnd)
          ) {
            validMapping = false;
          }
        }

        if (validMapping) {
          const leadingOk =
            !startsWithWord[pIdx] ||
            origStart === 0 ||
            !isWordCharCode(text.charCodeAt(origStart - 1));
          const trailingOk =
            !endsWithWord[pIdx] ||
            origEnd === textLength ||
            !isWordCharCode(text.charCodeAt(origEnd));

          if (leadingOk && trailingOk) {
            if (candidates === null) candidates = [];
            candidates.push({ start: origStart, end: origEnd, pIdx });
          }
        }

        matchNode = dictLink[matchNode];
      }
    }

    if (candidates === null) {
      return [];
    }

    if (candidates.length === 1) {
      const c = candidates[0];
      return [
        {
          start: c.start,
          end: c.end,
          text: text.slice(c.start, c.end),
          item: this._items[c.pIdx]
        }
      ];
    }

    candidates.sort((a, b) => a.start - b.start || b.end - a.end);

    const results = [];
    let lastEnd = 0;
    for (const c of candidates) {
      if (c.start >= lastEnd) {
        results.push({
          start: c.start,
          end: c.end,
          text: text.slice(c.start, c.end),
          item: this._items[c.pIdx]
        });
        lastEnd = c.end;
      }
    }

    return results;
  }
}
