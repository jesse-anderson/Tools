# HED Calculator sources

Sources behind `js/hed_calculator/hed-engine.js`. The engine carries the same
list as its `SOURCES` export, and the tool's Sources fold is rendered from that
export, so the page cannot drift from it. `tests/smoke/hed-calculator.spec.cjs`
asserts that every entry has a citation, an `https` link, at least one claim it
backs, and either an archived file or a stated reason it has none.

The PDFs under `sources/` are **not committed** (`data/.gitignore` allows
README, CSV and JSON only). This file is the record that survives in git.

## Archived

| File | Source |
|---|---|
| `fda_2005_mrsd_guidance.pdf` | FDA, *Guidance for Industry: Estimating the Maximum Safe Starting Dose in Initial Clinical Trials for Therapeutics in Adult Healthy Volunteers*, July 2005. <https://www.fda.gov/media/72309/download> |
| `elmeliegy_2021_hed_biologics.pdf` | Elmeliegy M, Udata C, Liao K, Yin D. Considerations on the Calculation of the Human Equivalent Dose from Toxicology Studies for Biologic Anticancer Agents. *Clin Pharmacokinet.* 2021;60(5):563-567. doi:10.1007/s40262-021-00987-2 |
| `nair_jacob_2016_dose_conversion.pdf` | Nair AB, Jacob S. A simple practice guide for dose conversion between animals and human. *J Basic Clin Pharm.* 2016;7(2):27-31. doi:10.4103/0976-0105.177703 |

Both journal PDFs were obtained by hand: PMC refuses scripted downloads, so a
`curl` for either writes an HTML error page with a `.pdf` name rather than
failing.

## Not archived

**Freireich EJ, Gehan EA, Rall DP, Schmidt LH, Skipper HE. Quantitative
comparison of toxicity of anticancer agents in mouse, rat, hamster, dog, monkey,
and man.** *Cancer Chemother Rep.* 1966;50(4):219-244. PubMed 4957125.

Not open access and not available from the publisher without a subscription.
It is the origin of `km = 100/K x W^0.33`, of the species K values, and of the
adult human row (60 kg at 1.6 m2 giving km 37). Every figure the tool takes from
it is quoted in the FDA 2005 guidance, which is archived, so nothing rests on
the original alone. If a copy turns up, drop it in as
`freireich_1966_toxicity_comparison.pdf` and clear the `notArchived` reason on
that entry in the engine.

## Read, but contributing no number

- EMA, *Guideline on strategies to identify and mitigate risks for first-in-human
  and early clinical trials with investigational medicinal products*
  (EMEA/CHMP/SWP/28367/07 Rev. 1, 2017). Why the disclaimer names MABEL as the
  route for high-risk biologics rather than this one.
- ICH S9, which governs anticancer agents and starts from a different dose
  (one tenth of the rodent STD10, or one sixth of the non-rodent HNSTD).

Neither sets a working weight range for people, which is the question that
prompted the December 2026 rework. No source read does.

## The one place the guidance disagrees with itself

Table 4 prints ten conversion factors said to come from
`(W_animal / W_human)^0.33`. Seven follow from it. Three do not, and the spec
leaves them out by name rather than bending the tolerance to fit:

| Species | Weights | Printed | From the formula |
|---|---|---|---|
| Mouse | 0.018 / 80 kg | 0.060 | 0.0625 |
| Rat | 0.400 / 50 kg | 0.213 | 0.2032 |
| Monkey | 1.5 / 80 kg | 0.319 | 0.2692 |

The monkey row is the clearest: the rabbit row has the same weight ratio and is
printed 0.269. Neither 0.33 nor the exact 1/3 reproduces any of the three.
