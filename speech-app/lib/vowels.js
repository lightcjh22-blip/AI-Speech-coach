/**
 * Yoon & Kang (2014) Korean monophthong formant reference (Hz).
 * Print p.143 tables 5–6: mean ± SD. Single source of truth for 64 values.
 * https://www.yoonjungkang.com/uploads/1/1/6/2/11625099/09yoon_kang_2014_malsori.pdf
 */

/** @typedef {{ mean: number, sd: number }} FormantStat */
/** @typedef {{ f1: FormantStat, f2: FormantStat }} VowelGenderRef */
/** @typedef {{ male: VowelGenderRef, female: VowelGenderRef }} VowelRef */

/** @type {Record<string, VowelRef>} */
export const VOWEL_REF = {
  ㅣ: {
    male: { f1: { mean: 325, sd: 29 }, f2: { mean: 1960, sd: 159 } },
    female: { f1: { mean: 360, sd: 35 }, f2: { mean: 2442, sd: 147 } },
  },
  ㅔ: {
    male: { f1: { mean: 448, sd: 42 }, f2: { mean: 1739, sd: 124 } },
    female: { f1: { mean: 500, sd: 38 }, f2: { mean: 2168, sd: 124 } },
  },
  ㅐ: {
    male: { f1: { mean: 444, sd: 46 }, f2: { mean: 1717, sd: 113 } },
    female: { f1: { mean: 480, sd: 47 }, f2: { mean: 2173, sd: 138 } },
  },
  ㅏ: {
    male: { f1: { mean: 638, sd: 58 }, f2: { mean: 1333, sd: 105 } },
    female: { f1: { mean: 825, sd: 65 }, f2: { mean: 1688, sd: 80 } },
  },
  ㅓ: {
    male: { f1: { mean: 486, sd: 42 }, f2: { mean: 1100, sd: 64 } },
    female: { f1: { mean: 595, sd: 56 }, f2: { mean: 1286, sd: 84 } },
  },
  ㅗ: {
    male: { f1: { mean: 412, sd: 38 }, f2: { mean: 984, sd: 60 } },
    female: { f1: { mean: 450, sd: 44 }, f2: { mean: 1103, sd: 98 } },
  },
  ㅜ: {
    male: { f1: { mean: 333, sd: 34 }, f2: { mean: 1066, sd: 70 } },
    female: { f1: { mean: 357, sd: 36 }, f2: { mean: 1203, sd: 120 } },
  },
  ㅡ: {
    male: { f1: { mean: 374, sd: 40 }, f2: { mean: 1381, sd: 98 } },
    female: { f1: { mean: 410, sd: 42 }, f2: { mean: 1706, sd: 141 } },
  },
};

export const VOWEL_ORDER = ["ㅣ", "ㅔ", "ㅐ", "ㅏ", "ㅓ", "ㅗ", "ㅜ", "ㅡ"];

/** Flat list of 64 numbers for integrity checks (mean,sd × f1,f2 × male,female × 8). */
export function flattenRefValues() {
  const out = [];
  for (const v of VOWEL_ORDER) {
    const ref = VOWEL_REF[v];
    for (const g of ["male", "female"]) {
      out.push(ref[g].f1.mean, ref[g].f1.sd, ref[g].f2.mean, ref[g].f2.sd);
    }
  }
  return out;
}

/**
 * Measured Hz minus table mean for the chosen group label.
 * Does NOT infer speaker sex from audio — caller supplies group.
 * @param {string} vowel
 * @param {"male"|"female"} group
 * @param {{ f1: number, f2: number }} measured
 */
export function vowelDelta(vowel, group, measured) {
  const ref = VOWEL_REF[vowel]?.[group];
  if (!ref || !measured) return null;
  return {
    vowel,
    group,
    measured: { f1: measured.f1, f2: measured.f2 },
    reference: {
      f1: ref.f1.mean,
      f2: ref.f2.mean,
      f1Sd: ref.f1.sd,
      f2Sd: ref.f2.sd,
    },
    deltaHz: {
      f1: measured.f1 - ref.f1.mean,
      f2: measured.f2 - ref.f2.mean,
    },
  };
}

/**
 * Public table payload for UI (means ± SD, not unlock thresholds).
 */
export function vowelTableForUi() {
  return VOWEL_ORDER.map((vowel) => ({
    vowel,
    male: VOWEL_REF[vowel].male,
    female: VOWEL_REF[vowel].female,
  }));
}
