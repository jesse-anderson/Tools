# Nicotine Patch PK Lab Data Provenance

Structured literature record, transcribed model parameters, and published
validation benchmarks used by `js/nicotine_patch_lab/nicotine-pk-engine.js`.

## Files

- `literature.json`: bibliographic metadata (authors, journal, year, DOI, PMID,
  PMCID) and model role for all seven cited clinical pharmacology papers.
- `parameters.csv`: every fixed-effect and variability parameter used in the
  engine, mapped to its exact source study and table.
- `benchmarks.csv`: published clinical reference figures (flip-flop half-lives,
  mean absorption time, dose-proportionality benchmarks, and cotinine conversion
  factor K) used to sanity-check model behavior.

## Implementation Decisions

- **Olsson Gisleskog 2021 per-patch release windows:** The two 16 h patches do not
  share a first-order release window. Nicorette releases `Fr1 = 40.0%` of the dose
  from `0` to `7.1 h` (`Frdur1 = 44.5%` of the 16 h application). Invisipatch
  releases `Fr1 = 71.9%` from its fitted `0.53 h` lag until `15 h`
  (`Frdur1 = 96.2%`). Both run a parallel zero-order pathway from `4.1 h` until
  removal, capped at `16 h`.
- **Olsson Gisleskog 2021 release normalization:** Each truncated first-order pool
  is normalized over its own `[lag, end]` window so a full `16 h` wear of either
  patch delivers exactly `F * patchMg` (`75.8%` of nominal patch strength). The
  paper does not state whether the fitted model left residual nicotine in the
  patch at truncation; normalizing assumes it did not.
- **Linakis 2017 depot clamp:** Because Linakis's Weibull absorption rate is a
  function of time since application rather than depot contents, absorption is
  clamped to available input plus depot mass so the skin depot stays non-negative
  while conserving mass.
- **Olsson Gisleskog 2021 cotinine:** Olsson Gisleskog did not fit a cotinine
  model, so the cotinine compartment on that path is a composite of three sources
  (Benowitz & Jacob 1994 fractional conversion, Hukkanen 2005 clearance and volume)
  rather than one published parent-metabolite model. The Linakis path uses that
  study's own apparent cotinine parameters.

## Raw PDFs (`sources/`)

`sources/` holds the archived full-text PDFs and is local-only, per the allowlist
in `data/.gitignore`. Every value in `parameters.csv` was transcribed from these
two archived papers:

- `clinpharmacokinet_2021_olssongisleskog_nicotine_poppk.pdf` (Tables 3 and 6,
  Sect. 3.5), https://pmc.ncbi.nlm.nih.gov/articles/PMC8016787/
- `bjcp_2017_linakis_transdermal_nicotine_cotinine_poppk.pdf` (Table 2, Figure 1),
  https://doi.org/10.1111/bcp.13393

Benchmark figures in `benchmarks.csv` come from papers that are not archived here:

- Gupta et al. (1993): `https://pmc.ncbi.nlm.nih.gov/articles/PMC1364642/`
- Benowitz & Jacob (1994): `https://doi.org/10.1038/clpt.1994.169`
- Hukkanen et al. (2005): `https://doi.org/10.1124/pr.57.1.3`
- Gorsline et al. (1993): `https://doi.org/10.1002/j.1552-4604.1993.tb03938.x`
- Fant et al. (2000): `https://doi.org/10.1016/s0091-3057(00)00399-3`
