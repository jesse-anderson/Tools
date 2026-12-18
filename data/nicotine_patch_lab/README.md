# Nicotine Patch PK Lab Data Provenance

Structured literature record, transcribed model parameters, and published
validation benchmarks used by `js/nicotine_patch_lab/nicotine-pk-engine.js`.

## Files

- `literature.json`: bibliographic metadata (authors, journal, year, DOI, PMID,
  PMCID) and model role for all seven cited clinical pharmacology papers.
- `parameters.csv`: every fixed-effect and variability parameter used in the
  engine, mapped to its exact source study and table.
- `benchmarks.csv`: published clinical reference figures (flip-flop half-lives,
  mean absorption time, dose-proportionality benchmarks, and 16 h patch peaks)
  used to sanity-check model behavior.

## Raw PDFs (`sources/`)

Outbound HTTP downloads from the sandbox shell are blocked by the environment
proxy, so full-text PDFs could not be saved directly into
`data/nicotine_patch_lab/sources/`. Parameter values in `parameters.csv` and
`benchmarks.csv` were verified via PubMed Central and PubMed search extracts.
Open-access PMC sources ready to archive locally into `sources/` on a host with
PMC access:

- Olsson Gisleskog et al. (2021): `https://pmc.ncbi.nlm.nih.gov/articles/PMC8016787/`
- Gupta et al. (1993): `https://pmc.ncbi.nlm.nih.gov/articles/PMC1364642/`
- Linakis et al. (2017): `https://doi.org/10.1111/bcp.13393`
- Benowitz & Jacob (1994): `https://doi.org/10.1038/clpt.1994.169`
- Hukkanen et al. (2005): `https://doi.org/10.1124/pr.57.1.3`
- Gorsline et al. (1993): `https://doi.org/10.1002/j.1552-4604.1993.tb03938.x`
- Fant et al. (2000): `https://doi.org/10.1016/s0091-3057(00)00399-3`
