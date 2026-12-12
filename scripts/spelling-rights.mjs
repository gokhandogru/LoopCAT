// Rights records below refer only to the pinned upstream data, not to the app.
// Keep all named notices and the elected licence text in the portable file.
const GPL2 = "../en/license.txt",
  GPL3 = "../es/GPLv3.txt",
  LGPL = "../es/LGPLv2.1.txt",
  LGPL3 = "../es/LGPLv3.txt";
const MPL = "../es/MPL-1.1.txt",
  MPL2 = "../tr_TR/LICENSE",
  APACHE = "../../spelling-woo/dictionaries/ie/license";
const TRI = "GPL-2.0 OR LGPL-2.1 OR MPL-1.1";
export const libreOfficeNotices = {
  af_ZA: ["LGPL-2.1", ["README_af_ZA.txt"]],
  an_ES: [
    "MPL-1.1 OR GPL-3.0+ OR LGPL-3.0+",
    ["LICENSES-en.txt", "README_an_ES.txt", "PROCEDENCIA.md", "licenses/AUTHORS-apertium.txt", "licenses/MPL-1.1.txt"]
  ],
  as_IN: ["GPL-3.0", ["README_as_IN.txt", GPL3]],
  be_BY: ["CC BY-SA 4.0 OR LGPL-3.0", ["README_be_BY.txt", LGPL3, GPL3]],
  bg_BG: ["GPL-2.0", ["COPYING"]],
  bn_BD: ["GPL-2.0", ["COPYING"]],
  bo: ["CC0", ["README.md"]],
  br_FR: ["LGPL", ["LICENSES-en.txt", LGPL]],
  bs_BA: [TRI, ["README.txt", MPL]],
  ckb: ["CC BY-SA 4.0", ["LICENSES-en.txt"]],
  cs_CZ: ["GPL", ["README_en.txt", "README_cs.txt", GPL2]],
  da_DK: [TRI, ["README_da_DK.txt", MPL]],
  de: ["GPL-2.0 OR GPL-3.0", ["README_de_DE_frami.txt", "COPYING_GPLv2"]],
  el_GR: [TRI, ["README_el_GR.txt", MPL]],
  eo: ["GPL-3.0", ["license-en.txt"]],
  et_EE: ["LGPL + EKI licence", ["README_et_EE.txt"]],
  fa_IR: ["Apache-2.0", ["LICENSE", "README_fa_IR.txt", APACHE]],
  fr_FR: ["MPL-2.0", ["dictionaries/README_dict_fr.txt", MPL2]],
  gd_GB: ["GPL-3.0+", ["LICENSES-en.txt", "README_gd_GB.txt", GPL3]],
  gl: ["GPL-3.0", ["README", "GPLv3.txt"]],
  gug: ["GFDL-1.2+", ["../../spelling-debian/hunspell-gug/copyright", "README_th_gug_PY.txt"]],
  gu_IN: ["GPL", ["README_gu_IN.txt", GPL2]],
  he_IL: ["AGPL-3.0+", ["README_he_IL.txt", "../../spelling-debian/hunspell-he/copyright"]],
  hi_IN: ["GPL-2.0+", ["COPYING", "Copyright", "README_hi_IN.txt"]],
  hr_HR: [TRI, ["README_hr_HR.txt", MPL]],
  hu_HU: ["MPL-2.0 OR LGPL-3.0+", ["README_hu_HU.txt", MPL2]],
  id: ["LGPL-3.0", ["LICENSE-dict", "README-dict.adoc", GPL3]],
  is: ["Public domain + CC BY-SA 3.0", ["license.txt"]],
  it_IT: ["GPL-3.0", ["README_it_IT.txt", GPL3]],
  kmr_Latn: ["GPL-3.0 OR LGPL-2.1 OR MPL-1.1", ["license.txt", "README_kmr_Latn.txt", MPL]],
  kn_IN: ["GPL-2.0+", ["README-kn_IN.txt", GPL2]],
  ko_KR: ["GPL-3.0", ["README_ko_KR.txt", GPL3]],
  lij_IT: ["MIT", ["LICENSE_lij_IT.txt", "README_lij_IT.txt"]],
  lo_LA: ["LGPL", ["README_lo_LA.txt", LGPL]],
  lt_LT: ["BSD-3-Clause", ["COPYING", "AUTHORS", "README"]],
  lv_LV: ["LGPL-2.1", ["license.txt", "README_lv_LV.txt"]],
  mn_MN: ["LPPL-1.3+", ["README_mn_MN.txt"]],
  mr_IN: ["GPL-2.0", ["COPYING"]],
  ne_NP: ["LGPL-2.1", ["README_ne_NP.txt", LGPL]],
  nl_NL: ["Revised BSD or CC BY 3.0", ["LICENSE.txt", "README.md"]],
  no: ["CC BY 4.0, CLARIN PUB +BY, GPL-2.0", ["README", "README_NO.txt", "COPYING"]],
  oc_FR: ["GPL", ["LICENSES-en.txt", GPL2]],
  pl_PL: ["Apache-2.0 (one option)", ["README_en.txt", APACHE]],
  pt_BR: ["LGPL-3.0 / MPL", ["README_en.txt", "README_pt_BR.txt", GPL3, LGPL3]],
  pt_PT: ["GPL / LGPL / MPL", ["LICENSES.txt", "README_pt_PT.txt", MPL]],
  ro: [TRI, ["README_EN.txt", "COPYING.MPL"]],
  ru_RU: ["Lebedev redistribution licence", ["README_ru_RU.txt"]],
  si_LK: ["GPL-3.0+", ["LICENSES-en.txt", GPL3]],
  sk_SK: [TRI, ["README_en.txt", "LICENSE.txt", MPL]],
  sl_SI: ["LGPL / GPL", ["README_sl_SI.txt", LGPL]],
  sq_AL: ["GPL-2.0+", ["README.txt", GPL2]],
  sr: ["LGPL-3.0+ OR MPL-2.0+ OR GPL-3.0+", ["README.txt", MPL2]],
  sv_SE: ["LGPL-3.0", ["LICENSE_en_US.txt", "LICENSE_sv_SE.txt", LGPL3, GPL3]],
  sw_TZ: ["LGPL", ["README_sw_TZ.txt", LGPL]],
  ta_IN: ["MPL-1.1", ["COPYING"]],
  te_IN: ["GPL-2.0+", ["README_te_IN.txt", GPL2]],
  th_TH: ["LGPL", ["README_th_TH.txt", LGPL]],
  uk_UA: ["MPL-1.1", ["README_uk_UA.txt", MPL]],
  vi: ["GPL-2.0", ["LICENSES-en.txt", "LICENSES-vi.txt", GPL2]]
};
export const supplements = [
  "cy",
  "el-polyton",
  "fo",
  "fur",
  "fy",
  "ga",
  "hy",
  "hyw",
  "ia",
  "ie",
  "ka",
  "la",
  "lb",
  "ltg",
  "mk",
  "nds",
  "rw",
  "tk",
  "tlh",
  "tlh-Latn"
];
export const debianLocales = {
  "myspell-tl": ["tl-PH", "GPL-2.0+"],
  "hunspell-dz": ["dz-BT", "CC0-1.0"],
  "hunspell-eu": ["eu", "LGPL-3.0+"],
  "hunspell-kk": ["kk-KZ", TRI],
  "hunspell-ml": ["ml-IN", "GPL-3.0+"],
  "hunspell-uz": ["uz-UZ", "GPL-2.0+"],
  "hunspell-de-at": ["de-AT", "GPL-2.0+", "standard"],
  "hunspell-de-ch": ["de-CH", "GPL-2.0+", "standard"],
  "hunspell-de-de": ["de-DE", "GPL-2.0+", "standard"],
  "hunspell-fr-classical": ["fr-FR", "MPL-2.0", "classical"],
  "hunspell-fr-comprehensive": ["fr-FR", "MPL-2.0", "traditional and reformed"],
  "hunspell-fr-revised": ["fr-FR", "MPL-2.0", "1990 reform"]
};
export function licenseFiles(label) {
  const files = [];
  if (label.includes("MPL-1.1")) files.push(MPL);
  else if (label.includes("MPL-2.0")) files.push(MPL2);
  else if (label.includes("LGPL-3")) files.push(LGPL3, GPL3);
  else if (label.includes("LGPL-2")) files.push(LGPL);
  else if (label.includes("GPL-3")) files.push(GPL3);
  else if (label.includes("GPL-2")) files.push(GPL2);
  return files.map((file) => ".cache/spelling-lib/es/" + file);
}
