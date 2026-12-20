"""Classify every scorable SR Legacy food by taxon and tissue.

Writes data/amino_acid_lab/tissue_classes.csv, one row per food in
foods.csv. The muscle-measured compound tables (carnosine, anserine,
creatine and the rest in other_compounds.csv) were measured in named
skeletal muscles of named species. A food may carry such a measurement
only when its taxon and its tissue both match, so both are stated per
food here instead of being guessed from the description at run time.

muscle_measured is the gate, and it has three values:

  yes            the food is skeletal muscle of a species a source
                 measured, and SR says it holds muscle and nothing else
                 ("separable lean only", "meat only")
  basis_differs  the same muscle of the same species, but this food is
                 not pure muscle at the measured water content: fat or
                 skin is attached, water or a coating was added, or it
                 was dried. A figure measured per gram of muscle is
                 then high or low for this food by an amount SR does
                 not give, and the note says which way and why
  no             the measurement does not apply at all: wrong tissue,
                 wrong species, or a formulated food with no single
                 tissue

Rules are ordered and each one is written out here. Individual calls no
rule can make live in OVERRIDES, keyed by fdc_id, with the reason.

  python scripts/build-tissue-classes.py
  python scripts/build-tissue-classes.py --check
"""

import argparse
import csv
import io
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
FOODS = os.path.join(ROOT, 'data', 'amino_acid_lab', 'foods.csv')
OUT = os.path.join(ROOT, 'data', 'amino_acid_lab', 'tissue_classes.csv')

COLUMNS = ['fdc_id', 'description', 'taxon', 'tissue_class', 'muscle_cut',
           'trim', 'state', 'muscle_measured', 'note']

# What the tissue is. Only skeletal_muscle can carry a muscle
# measurement, and not every skeletal_muscle food does.
TISSUE_CLASSES = [
    'skeletal_muscle',
    'cardiac_muscle',
    'smooth_muscle',
    'organ',
    'adipose',
    'connective',
    'blood',
    'bone_inclusive',
    'mixed_animal',
    'not_animal_tissue',
]

TAXA = [
    'beef', 'pork', 'lamb', 'veal', 'goat', 'game',
    'chicken', 'turkey', 'duck', 'goose', 'other_poultry',
    'finfish', 'shellfish', 'dairy', 'egg', 'plant', 'mixed', 'other',
]

TRIMS = ['lean_only', 'lean_and_fat', 'meat_only', 'meat_and_skin',
         'unstated', '']

STATES = ['raw', 'cooked', 'unstated']

# Raw or cooked, which the compound sources also state, so the join needs
# it on both sides. Ordered: a description that names a cooking method is
# cooked even when the word "cooked" is absent, which is how SR writes
# "Pork, cured, ham, boneless, extra lean, roasted".
STATE_RULES = [
    (r'\braw\b|\bunprepared\b|\bunheated\b|\buncooked\b', 'raw'),
    (r'\bcooked\b|\bheated\b|\broasted\b|\bbraised\b|\bbroiled\b'
     r'|\bgrilled\b|\bsimmered\b|\bstewed\b|\bfried\b|\bbaked\b'
     r'|\bmicrowaved\b|\bbrowned\b|\bsteamed\b|\bboiled\b'
     r'|\brotisserie\b|\bdehydrated\b|\bsmoked\b|\bcooked-roasted\b'
     r'|\bpan-broil\b|\bprepared\b|\bcanned\b|\bglazed\b', 'cooked'),
]

MEASURED = ['yes', 'basis_differs', 'no']

# Food groups that hold no animal tissue at all. Every food in one of
# these is not_animal_tissue whatever its description says, which keeps
# "Beans, kidney" and "Apples, raw, with skin" out of the organ and
# connective classes.
PLANT_GROUPS = {
    'Vegetables and Vegetable Products',
    'Fruits and Fruit Juices',
    'Cereal Grains and Pasta',
    'Legumes and Legume Products',
    'Nut and Seed Products',
    'Spices and Herbs',
}

# Groups whose foods are formulated rather than a cut of tissue. A
# cheeseburger holds beef skeletal muscle, but not in a stated proportion
# and not at a stated state, so nothing measured per gram of muscle can
# be put on it.
MIXED_GROUPS = {
    'Baked Products',
    'Fast Foods',
    'Snacks',
    'Restaurant Foods',
    'Sweets',
    'Soups, Sauces, and Gravies',
    'Baby Foods',
    'Breakfast Cereals',
    'Meals, Entrees, and Side Dishes',
    'Beverages',
    'American Indian/Alaska Native Foods',
    'Fats and Oils',
}

# Leading token of the description to a taxon, within the animal groups.
TAXON_BY_HEAD = {
    'beef': 'beef', 'beef composite': 'beef', 'corned beef loaf': 'beef',
    'pastrami': 'beef',
    'pork': 'pork', 'pork loin': 'pork', 'bacon': 'pork',
    'canadian bacon': 'pork', 'ham': 'pork', 'pork sausage': 'pork',
    'braunschweiger (a liver sausage)': 'pork', 'liver cheese': 'pork',
    'liver sausage': 'pork', 'liverwurst spread': 'pork',
    'lamb': 'lamb',
    'veal': 'veal',
    'bison': 'game', 'game meat': 'game',
    'chicken': 'chicken', 'chicken breast': 'chicken',
    'chicken breast tenders': 'chicken', 'chicken patty': 'chicken',
    'chicken spread': 'chicken',
    'turkey': 'turkey', 'turkey breast': 'turkey',
    'turkey from whole': 'turkey', 'turkey roast': 'turkey',
    'turkey sticks': 'turkey', 'turkey thigh': 'turkey',
    'turkey and gravy': 'turkey',
    'duck': 'duck', 'goose': 'goose', 'pate de foie gras': 'goose',
    'emu': 'other_poultry', 'ostrich': 'other_poultry',
    'guinea hen': 'other_poultry', 'pheasant': 'other_poultry',
    'quail': 'other_poultry', 'squab': 'other_poultry',
    'poultry': 'other_poultry',
    'fish': 'finfish', 'salmon': 'finfish',
    'crustaceans': 'shellfish', 'mollusks': 'shellfish',
}

# Game meats SR files under Lamb, Veal, and Game. Listed so the taxon is
# never read as lamb.
GAME_WORDS = (
    'bison', 'buffalo', 'caribou', 'deer', 'elk', 'moose', 'antelope',
    'beaver', 'bear', 'boar', 'horse', 'rabbit', 'squirrel', 'muskrat',
    'opossum', 'raccoon', 'seal', 'whale', 'goat',
)

# Organ words, used two ways: to name the tissue of a single-organ food,
# and to name what a formulated food is built on without claiming the
# food is that tissue.
ORGAN_WORDS = [
    (r'\bbrains?\b', 'brain'),
    (r'\bliver\b|liverwurst|foie gras|liver sausage|liver cheese', 'liver'),
    (r'\bkidneys?\b', 'kidney'),
    (r'\bpancreas\b', 'pancreas'),
    (r'\bspleen\b|\bmelt\b', 'spleen'),
    (r'\bthymus\b|sweetbread', 'thymus'),
    (r'\blungs?\b|\blights\b', 'lung'),
]

# Ordered tissue rules for a food in an animal group. First match wins,
# so a narrower pattern comes before a wider one.
TISSUE_RULES = [
    # Bacon and breakfast strips are pork belly: muscle and fat in no
    # proportion SR states, so neither a muscle figure nor a fat figure
    # can be put on them. Canadian bacon is cured loin and is a cut, so
    # it is excluded here and falls through to skeletal_muscle.
    (r'(?<!canadian )\bbacon\b|breakfast strips', 'mixed_animal',
     'belly or strip bacon, muscle and fat in no stated proportion'),
    # Composites of several tissues, matched before the organ words, or
    # "meat and skin and giblets and neck" would read as giblets.
    (r'giblets and neck|giblets, and neck', 'mixed_animal',
     'whole bird: muscle, skin, organ meats and neck'),
    (r'\bgiblets?\b', 'organ', 'giblets, a mixture of organ meats'),
    # Single organs.
    (r'\bbrains?\b', 'organ', 'brain'),
    (r'\bliver\b|foie gras', 'organ', 'liver'),
    (r'\bkidneys?\b', 'organ', 'kidney'),
    (r'\bpancreas\b', 'organ', 'pancreas'),
    (r'\bspleen\b|\bmelt\b', 'organ', 'spleen'),
    (r'\bthymus\b|sweetbread', 'organ', 'thymus'),
    (r'\blungs?\b|\blights\b', 'organ', 'lung'),
    (r'\btestes\b|\btesticles?\b', 'organ', 'testis'),
    # Muscle that is not skeletal muscle.
    (r'\bhearts?\b', 'cardiac_muscle', 'heart'),
    (r'\bgizzards?\b', 'smooth_muscle', 'gizzard'),
    (r'\btripe\b|\bstomach\b|chitterling|\bintestines?\b',
     'smooth_muscle', 'gut wall'),
    # Fat trimmed away from muscle.
    (r'separable fat|seam fat|external fat|leaf fat|\bsuet\b|\blard\b'
     r'|tallow|salt pork|\bfatback\b|\bbackfat\b|cracklings'
     r'|intermuscular fat|subcutaneous fat',
     'adipose', 'fat, trimmed away from muscle'),
    # Skin and other connective tissue with no muscle. "skin only" and
    # "skin (light and dark)" are skin alone; "meat and skin" is muscle
    # with skin on it and falls through to skeletal_muscle below.
    (r'\bskin only\b|\bskin \(|,\s*skin,|,\s*skin$|\bpork rinds?\b|\bgelatins?\b'
     r'|\bcartilage\b|\btendons?\b',
     'connective', 'skin or other connective tissue, no muscle'),
    (r'\bblood sausage\b|\bblood\b', 'blood', 'blood'),
    # Mechanically separated product carries bone and marrow.
    (r'mechanically separated|mechanically deboned', 'bone_inclusive',
     'mechanically separated, so bone and marrow are in it'),
    # Carcass parts that are mostly skin, fat and connective tissue.
    (r'\bears\b|\bsnout\b|\bfeet\b|\btails?\b|\bjowl\b|\bhocks?\b'
     r'|head cheese|\bscrapple\b',
     'mixed_animal', 'carcass part of skin, fat and connective tissue'),
    (r'\btongue\b', 'skeletal_muscle', 'tongue'),
    (r'\bcarcass\b', 'mixed_animal',
     'whole carcass, muscle with fat and bone'),
]

# Cut of skeletal muscle, for foods where a source names the same cut.
CUT_RULES = [
    (r'\bround\b', 'round'),
    (r'\bchuck\b', 'chuck'),
    (r'short loin|top loin|\bloin\b|tenderloin|\bsirloin\b', 'loin'),
    (r'\brib\b|rib eye|ribeye|\bribs\b', 'rib'),
    (r'\bbrisket\b', 'brisket'),
    (r'\bflank\b|\bplate\b|\bskirt\b', 'flank'),
    (r'\bshoulder\b|\bblade\b|\barm\b|\bforeshank\b', 'shoulder'),
    (r'\bleg\b|\bshank\b|\bham\b|\bhind\b|\brump\b', 'leg'),
    (r'\bbreast\b|light meat', 'breast'),
    (r'\bthigh\b|\bdrumstick\b|dark meat', 'thigh'),
    (r'\bwing\b', 'wing'),
    (r'\bground\b|\bpatty\b|\bpatties\b', 'ground'),
    (r'composite|retail cuts|\bwhole\b|all classes', 'composite'),
]

# SR's own words for what is attached to the muscle. Ordered: the longer
# phrase first, since "separable lean and fat" contains "lean".
TRIM_RULES = [
    (r'separable lean and fat|\blean and fat\b', 'lean_and_fat'),
    (r'separable lean only|\blean only\b|\blean, \b|\blean,$', 'lean_only'),
    (r'meat and skin|meat, skin', 'meat_and_skin'),
    (r'meat only', 'meat_only'),
    # SR files poultry muscle without skin as "light meat" or "dark
    # meat" alone; the entries that include skin say so, and are caught
    # by the rule above.
    (r'light meat|dark meat', 'meat_only'),
]

# Taxa whose skeletal muscle a source measured. Everything else is `no`
# even when the tissue is skeletal muscle: carnosine and anserine differ
# by orders of magnitude between a cow, a chicken and a tuna, and
# nothing in the archived tables covers emu, ostrich, game, duck, goose,
# finfish or shellfish.
MEASURED_TAXA = {'beef', 'pork', 'lamb', 'veal', 'chicken', 'turkey'}

# Reasons a food that is the right tissue of the right species still
# cannot carry a figure measured per gram of muscle without being low or
# high by an amount SR does not give. First match wins; the trim reason
# is added on top of whichever of these applies.
DILUTION_RULES = [
    (r'water added|added water|added solution|with natural juices'
     r'|pre-basted|\bbrine\b|in broth|with broth',
     'water was added to this food, so every figure per gram is low by '
     'the added fraction'),
    (r'\bcured\b|\bcanned\b|\bsmoked\b|\bcorned\b|\bpastrami\b'
     r'|canadian bacon',
     'cured or canned, so added water and salt shift the per-gram basis'),
    (r'\bbreaded\b|\bbattered\b|, batter\b|, flour\b|\bglazed\b',
     'a coating is part of this food, so every figure per gram is low by '
     'the coating'),
    (r'dehydrated|\bdried\b|freeze-dried',
     'dried, so every figure per gram is high by the water removed'),
    (r'\bseasoned\b|flavored|barbecue|\bbbq\b|\bteriyaki\b|\bmarinated\b',
     'seasoned or flavored, so part of the weight is not the meat'),
    # SR states the split for these, but the food is still muscle plus
    # that much fat, not muscle alone.
    (r'\d+%\s*lean', 'ground meat with the fat SR states mixed back in'),
    (r'\bground\b|\bcrumbles\b',
     'ground, and SR does not state how much fat is mixed in'),
]

TRIM_DILUTION = {
    'lean_and_fat': 'SR says separable fat is attached',
    'meat_and_skin': 'SR says the skin is attached',
}

TONGUE_NOTE = ('skeletal muscle, but no source measured tongue; the beef '
               'and lamb figures are from loin, round, chuck and named '
               'hindquarter muscles')

# Individual calls no rule can make. fdc_id -> dict of fields to set.
OVERRIDES = {
    # Unsweetened gelatin powder is hydrolyzed collagen from hide and
    # bone. It is animal connective tissue protein, not a formulated
    # food, and SR files it under Sweets with the desserts made from it.
    # It is also the one food in the set with a genuine zero for
    # tryptophan, at 85.6 g protein.
    169599: {'tissue_class': 'connective', 'taxon': 'mixed',
             'note': 'hydrolyzed collagen from hide and bone, no muscle; '
                     'species not stated'},
    # The desserts are mostly sugar, but gelatin is the only protein in
    # them, so calling them not_animal_tissue would mislead.
    168775: {'tissue_class': 'mixed_animal', 'taxon': 'mixed',
             'note': 'gelatin dessert mix; gelatin is the only protein'},
    169596: {'tissue_class': 'mixed_animal', 'taxon': 'mixed',
             'note': 'gelatin dessert mix; gelatin is the only protein'},
    169691: {'tissue_class': 'mixed_animal', 'taxon': 'mixed',
             'note': 'gelatin dessert mix; gelatin is the only protein'},
    169692: {'tissue_class': 'mixed_animal', 'taxon': 'mixed',
             'note': 'gelatin dessert mix; gelatin is the only protein'},
    169693: {'tissue_class': 'mixed_animal', 'taxon': 'mixed',
             'note': 'gelatin dessert mix; gelatin is the only protein'},
    # SR names no organ in this one, so nothing here says it is liver
    # pate rather than any other kind.
    172967: {'tissue_class': 'mixed_animal', 'taxon': 'mixed',
             'note': 'pate; SR does not say what it is made of'},
    # SR files turkey bacon under Sausages, where the leading word is
    # "Bacon", which would otherwise read as pork.
    171640: {'taxon': 'turkey'},
    # Formed poultry products. Each is ground or chopped muscle with a
    # coating, a binder or a sauce in no proportion SR gives, so none is
    # a cut of tissue. Listed one at a time because the names have
    # nothing in common that a rule could key on without also catching
    # the ground beef and turkey patties, which SR does state the lean
    # and fat split for.
    171512: {'tissue_class': 'mixed_animal',
             'note': 'formed and coated chicken patty'},
    171513: {'tissue_class': 'mixed_animal',
             'note': 'formed and coated chicken patty'},
    171514: {'tissue_class': 'mixed_animal',
             'note': 'breaded chicken tenders, coating included'},
    171515: {'tissue_class': 'mixed_animal',
             'note': 'breaded chicken tenders, coating included'},
    171103: {'tissue_class': 'mixed_animal',
             'note': 'breaded and battered turkey sticks, coating included'},
    171500: {'tissue_class': 'mixed_animal',
             'note': 'turkey with gravy, proportions not stated'},
    171503: {'tissue_class': 'mixed_animal',
             'note': 'boneless formed and seasoned roast of light and '
                     'dark meat'},
    # SR names the bird in these two, but the leading word is "Pate".
    172928: {'taxon': 'chicken'},
    172929: {'taxon': 'goose'},
    # Flaked, chopped and re-formed, so it is not a cut.
    170600: {'tissue_class': 'mixed_animal',
             'note': 'beef flaked, chopped and formed into a sheet'},
}


def read_foods():
    with open(FOODS, encoding='utf-8', newline='') as fh:
        return list(csv.DictReader(fh))


def taxon_of(group, description):
    if group in PLANT_GROUPS:
        return 'plant'
    head = description.split(',')[0].strip().lower()
    low = description.lower()
    if group == 'Dairy and Egg Products':
        return 'egg' if head.startswith('egg') else 'dairy'
    if group == 'Lamb, Veal, and Game Products':
        for word in GAME_WORDS:
            if re.search(r'\b' + word + r'\b', low):
                return 'game'
    if group in ('Beef Products', 'Pork Products', 'Poultry Products',
                 'Lamb, Veal, and Game Products',
                 'Finfish and Shellfish Products'):
        if head in TAXON_BY_HEAD:
            return TAXON_BY_HEAD[head]
        # Fall back to the group, since every food in these groups comes
        # from the kind of animal the group names.
        return {'Beef Products': 'beef', 'Pork Products': 'pork',
                'Poultry Products': 'other_poultry',
                'Lamb, Veal, and Game Products': 'lamb',
                'Finfish and Shellfish Products': 'finfish'}[group]
    if group == 'Sausages and Luncheon Meats':
        return TAXON_BY_HEAD.get(head, 'mixed')
    return 'other'


def organ_word(low):
    for pattern, word in ORGAN_WORDS:
        if re.search(pattern, low):
            return word
    return ''


def tissue_of(group, description):
    """Returns (tissue_class, note)."""
    low = description.lower()
    if group in PLANT_GROUPS:
        return 'not_animal_tissue', ''
    if group == 'Dairy and Egg Products':
        return 'not_animal_tissue', 'milk or egg, not a tissue'
    if group in MIXED_GROUPS:
        return 'not_animal_tissue', 'formulated food, no single tissue'
    # A sausage or luncheon meat is a formulation, so an organ word in
    # its name says what it is built on, not what tissue it is.
    if group == 'Sausages and Luncheon Meats':
        organ = organ_word(low)
        if organ:
            return 'mixed_animal', ('formulated meat built on %s, with '
                                    'trim and fat' % organ)
        if re.search(r'\bblood sausage\b', low):
            return 'blood', 'blood sausage'
        return 'mixed_animal', 'sausage or luncheon meat, no single tissue'
    for pattern, cls, note in TISSUE_RULES:
        if re.search(pattern, low):
            return cls, note
    return 'skeletal_muscle', ''


def cut_of(tissue, description):
    if tissue != 'skeletal_muscle':
        return ''
    low = description.lower()
    for pattern, cut in CUT_RULES:
        if re.search(pattern, low):
            return cut
    return 'unspecified'


def state_of(description):
    low = description.lower()
    for pattern, state in STATE_RULES:
        if re.search(pattern, low):
            return state
    return 'unstated'


def trim_of(tissue, description):
    if tissue != 'skeletal_muscle':
        return ''
    low = description.lower()
    for pattern, trim in TRIM_RULES:
        if re.search(pattern, low):
            return trim
    return 'unstated'


def build():
    out = []
    foods = read_foods()
    # An override keyed to an fdc_id that is not in the set would do
    # nothing and say nothing, which is how a mistyped key lands its note
    # on another food or on none.
    ids = set(int(r['fdc_id']) for r in foods)
    missing = sorted(set(OVERRIDES) - ids)
    if missing:
        raise SystemExit('OVERRIDES names foods that are not in '
                         'foods.csv: %s' % missing)
    for row in foods:
        fdc_id = int(row['fdc_id'])
        group = row['food_group']
        desc = row['description']
        taxon = taxon_of(group, desc)
        tissue, note = tissue_of(group, desc)
        cut = cut_of(tissue, desc)
        trim = trim_of(tissue, desc)
        state = state_of(desc)

        measured = 'no'
        if tissue == 'skeletal_muscle' and taxon in MEASURED_TAXA:
            if note == 'tongue':
                note = TONGUE_NOTE
            else:
                low = desc.lower()
                reasons = []
                for pattern, reason in DILUTION_RULES:
                    if re.search(pattern, low):
                        reasons.append(reason)
                        break
                if trim in TRIM_DILUTION:
                    reasons.append(TRIM_DILUTION[trim])
                measured = 'basis_differs' if reasons else 'yes'
                note = '; '.join(reasons)

        record = {
            'fdc_id': fdc_id,
            'description': desc,
            'taxon': taxon,
            'tissue_class': tissue,
            'muscle_cut': cut,
            'trim': trim,
            'state': state,
            'muscle_measured': measured,
            'note': note,
        }
        if fdc_id in OVERRIDES:
            record.update(OVERRIDES[fdc_id])
            if record['tissue_class'] != 'skeletal_muscle':
                record['muscle_cut'] = ''
                record['trim'] = ''
                record['muscle_measured'] = 'no'
        out.append(record)

    for row in out:
        assert row['taxon'] in TAXA, row
        assert row['tissue_class'] in TISSUE_CLASSES, row
        assert row['trim'] in TRIMS, row
        assert row['state'] in STATES, row
        assert row['muscle_measured'] in MEASURED, row
        if row['tissue_class'] != 'skeletal_muscle':
            assert row['muscle_cut'] == '' and row['trim'] == '', row
            assert row['muscle_measured'] == 'no', row
        if row['muscle_measured'] != 'no':
            assert row['tissue_class'] == 'skeletal_muscle', row
            assert row['taxon'] in MEASURED_TAXA, row
    return out


def render(rows):
    buf = io.StringIO(newline='')
    writer = csv.DictWriter(buf, fieldnames=COLUMNS, lineterminator='\n')
    writer.writeheader()
    writer.writerows(rows)
    return buf.getvalue()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--check', action='store_true',
                        help='change nothing, exit non-zero if stale')
    args = parser.parse_args()
    text = render(build())
    if args.check:
        if not os.path.exists(OUT):
            print('tissue_classes.csv is missing')
            return 1
        with open(OUT, encoding='utf-8', newline='') as fh:
            if fh.read() != text:
                print('tissue_classes.csv is stale')
                return 1
        print('tissue_classes.csv is current')
        return 0
    with open(OUT, 'w', encoding='utf-8', newline='') as fh:
        fh.write(text)
    print('wrote %s' % OUT)
    return 0


if __name__ == '__main__':
    sys.exit(main())
