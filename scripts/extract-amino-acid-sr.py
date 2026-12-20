"""
Pull the amino acid rows out of USDA FoodData Central SR Legacy into the CSVs
that scripts/build-amino-acid-data.py turns into JavaScript.

Run with the downloaded zip, which is public domain and is not kept in the repo:
  https://fdc.nal.usda.gov/fdc-datasets/FoodData_Central_sr_legacy_food_csv_2018-04.zip

  python -I scripts/extract-amino-acid-sr.py <zip> --out data/amino_acid_lab

Only foods carrying all eleven scored amino acids are written, since a partial
set cannot be scored and a zero would read as a measured absence.
"""

import argparse
import csv
import io
import os
import sys
import zipfile
from collections import defaultdict

# FoodData Central carries two nutrient id systems and food_nutrient.csv joins
# on the modern `id`, not the legacy `nutrient_nbr` shown beside it here. A
# generator written against the 500 series matches nothing, silently.
NUTRIENTS = {
    '1003': ('protein', 203),
    '1051': ('water', 255),
    '1008': ('energy', 208),
    '1210': ('tryptophan', 501),
    '1211': ('threonine', 502),
    '1212': ('isoleucine', 503),
    '1213': ('leucine', 504),
    '1214': ('lysine', 505),
    '1215': ('methionine', 506),
    '1216': ('cystine', 507),
    '1217': ('phenylalanine', 508),
    '1218': ('tyrosine', 509),
    '1219': ('valine', 510),
    '1220': ('arginine', 511),
    '1221': ('histidine', 512),
    '1222': ('alanine', 513),
    '1223': ('aspartic_acid', 514),
    '1224': ('glutamic_acid', 515),
    '1225': ('glycine', 516),
    '1226': ('proline', 517),
    '1227': ('serine', 518),
    '1228': ('hydroxyproline', 521),
}

# The eleven scored in DIAAS and PDCAAS. Cystine and methionine are summed as
# SAA, phenylalanine and tyrosine as AAA, by the engine rather than here.
SCORED = ['tryptophan', 'threonine', 'isoleucine', 'leucine', 'lysine',
          'methionine', 'cystine', 'phenylalanine', 'tyrosine', 'valine',
          'histidine']

# Everything else kept per food, scored or not.
EXTRA = ['arginine', 'alanine', 'aspartic_acid', 'glutamic_acid', 'glycine',
         'proline', 'serine', 'hydroxyproline']

AMINO = SCORED + EXTRA


def read(zf, name, root):
    with zf.open(f'{root}/{name}') as raw:
        text = io.TextIOWrapper(raw, encoding='utf-8-sig', newline='')
        yield from csv.DictReader(text)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('zip')
    ap.add_argument('--out', required=True)
    args = ap.parse_args()

    zf = zipfile.ZipFile(args.zip)
    root = os.path.commonprefix(zf.namelist()).rstrip('/')

    categories = {r['id']: r['description'] for r in read(zf, 'food_category.csv', root)}
    # Store the short code per value and the wording once, in its own file. Many
    # SR amino acid values are imputed from a similar food rather than measured,
    # so the page shows the code beside the number; repeating the full sentence
    # in every one of 19 columns tripled the file for nothing.
    derivation_rows = list(read(zf, 'food_nutrient_derivation.csv', root))
    derivations = {r['id']: r['code'] for r in derivation_rows}
    foods = {r['fdc_id']: r for r in read(zf, 'food.csv', root)}
    sr_ids = [r['fdc_id'] for r in read(zf, 'sr_legacy_food.csv', root)]

    # The nitrogen-to-protein factor is per food and varies (6.25 default, 5.7
    # wheat, 6.38 milk), so mg per g protein and the score with it depend on it.
    # 194 foods carry a stored 0, which is not a factor; those are left blank.
    #
    # It does not join to a food directly. food_protein_conversion_factor keys
    # on food_nutrient_conversion_factor_id, and that table carries the fdc_id,
    # so the join is through it. Reading fdc_id off the first table raises a
    # KeyError rather than quietly returning nothing, which is the kinder of
    # the two failures this dataset offers.
    conversion_food = {r['id']: r['fdc_id']
                       for r in read(zf, 'food_nutrient_conversion_factor.csv', root)}
    # Kept as the source's own text, not round-tripped through float: 22 foods
    # publish a factor of 6, and str(float('6')) writes 6.0, which is the same
    # number spelled in digits the source never used. float() is only the test
    # that it parses and is above zero.
    factors = {}
    for r in read(zf, 'food_protein_conversion_factor.csv', root):
        fdc_id = conversion_food.get(r['food_nutrient_conversion_factor_id'])
        if fdc_id is None:
            continue
        try:
            v = float(r['value'])
        except ValueError:
            continue
        if v > 0:
            factors[fdc_id] = r['value']

    values = defaultdict(dict)
    derived = defaultdict(dict)
    for r in read(zf, 'food_nutrient.csv', root):
        key = NUTRIENTS.get(r['nutrient_id'])
        if key is None or r['amount'] == '':
            continue
        name = key[0]
        values[r['fdc_id']][name] = r['amount']
        code = derivations.get(r['derivation_id'])
        if code:
            derived[r['fdc_id']][name] = code

    portions = defaultdict(list)
    for r in read(zf, 'food_portion.csv', root):
        if r['fdc_id'] in values and r['gram_weight']:
            portions[r['fdc_id']].append(r)

    keep = [f for f in sr_ids if all(a in values[f] for a in SCORED)]
    skipped_no_factor = sum(1 for f in keep if f not in factors)

    os.makedirs(args.out, exist_ok=True)

    foods_path = os.path.join(args.out, 'foods.csv')
    with open(foods_path, 'w', newline='', encoding='utf-8') as fh:
        cols = (['fdc_id', 'description', 'food_group', 'protein_g', 'water_g',
                 'energy_kcal', 'nitrogen_factor']
                + [f'{a}_g' for a in AMINO]
                + [f'{a}_derivation' for a in AMINO])
        w = csv.writer(fh)
        w.writerow(cols)
        for f in keep:
            food = foods[f]
            row = [f, food['description'],
                   categories.get(food['food_category_id'], ''),
                   values[f].get('protein', ''), values[f].get('water', ''),
                   values[f].get('energy', ''),
                   factors.get(f, '')]
            row += [values[f].get(a, '') for a in AMINO]
            row += [derived[f].get(a, '') for a in AMINO]
            w.writerow(row)

    portions_path = os.path.join(args.out, 'portions.csv')
    with open(portions_path, 'w', newline='', encoding='utf-8') as fh:
        w = csv.writer(fh)
        # All 14,449 SR Legacy portion rows carry measure_unit_id 9999, which
        # means undetermined, and a blank portion_description; the household
        # measure is always the modifier. Both other columns are constant
        # across the whole dataset, so they are not written: shipping
        # "undetermined" and "" beside every portion says nothing.
        w.writerow(['fdc_id', 'amount', 'measure', 'gram_weight'])
        for f in keep:
            for p in sorted(portions[f], key=lambda r: r.get('seq_num') or ''):
                w.writerow([f, p.get('amount', ''),
                            p.get('modifier', ''), p['gram_weight']])

    legend_path = os.path.join(args.out, 'derivation_codes.csv')
    with open(legend_path, 'w', newline='', encoding='utf-8') as fh:
        w = csv.writer(fh)
        w.writerow(['code', 'description'])
        for r in sorted(derivation_rows, key=lambda r: r['code']):
            w.writerow([r['code'], ' '.join(r['description'].split())])

    missing_hyp = sum(1 for f in keep if 'hydroxyproline' not in values[f])
    print(f'foods written       {len(keep)}')
    print(f'  no nitrogen factor {skipped_no_factor} (left blank, never defaulted to 6.25)')
    print(f'  no hydroxyproline  {missing_hyp} (blank, which is no data and not zero)')
    print(f'portions written    {sum(len(portions[f]) for f in keep)}')
    print(f'wrote {foods_path}')
    print(f'wrote {portions_path}')


if __name__ == '__main__':
    sys.exit(main())
