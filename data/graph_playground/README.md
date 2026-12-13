# Graph Playground sources

Data behind three samples on `tools/graph-playground.html`.
`node scripts/build-graph-playground-samples.mjs` turns these files into
`js/graph_playground/sample-sourced.js`. Retrieved 2026-12-13.

## citric_acid_cycle.csv, citric_acid_cycle_compounds.csv

Rhea, <https://www.rhea-db.org>, CC BY 4.0. Equations and ChEBI ids are as Rhea
gives them. ChEBI, <https://www.ebi.ac.uk/chebi/>, CC BY 4.0: names, formulas and
charges, as they are at pH 7.3.

`enzyme` and `cell_direction` were added here. Rhea's direction is a convention,
and two of the eight run the other way in the cycle. The step from succinyl-CoA
is shown with GDP. Rhea also lists a form with ADP (RHEA:17661).

## synthesis_gas.csv

- <https://doi.org/10.1039/d4su00647j>, RSC Sustainability 2025, CC BY 3.0.
- <https://doi.org/10.3390/ma12233902>, Materials 2019, CC BY 4.0.

Equations and reaction heats are kept as printed, beside the form the page uses.
Ammonia is printed for one NH3 and doubled here, heat included. The first paper
also prints -401.4 kJ/mol for burning methane to CO2 and 2 H2O. Formation
enthalpies give about -802, so that line was left out.

## serengeti_species.csv, serengeti_links.csv

Tables S1 and S2 of Baskerville et al. 2011, "Spatial Guilds in the Serengeti
Food Web Revealed by a Bayesian Group Model", PLoS Computational Biology,
<https://doi.org/10.1371/journal.pcbi.1002321>, CC BY 4.0. Only a first line
reading `%auto-ignore` was removed.

## serengeti_mammals.csv

The 32 animals in those tables. Classification from the GBIF backbone
taxonomy, <https://doi.org/10.15468/39omei>, CC BY 4.0. English names were added
here. The page draws these animals and gives the plants as a count for each.
