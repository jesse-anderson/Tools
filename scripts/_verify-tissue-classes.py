"""Check tissue_classes.csv against the food descriptions themselves.

A manual diagnostic, not part of any suite. It shares no table with
build-tissue-classes.py on purpose: it re-reads foods.csv and asserts
what has to be true of the result, so a rule that drops a food or
widens the muscle gate shows up here rather than in a published figure.

  python scripts/_verify-tissue-classes.py
"""

import csv
import io
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.stdout.reconfigure(encoding='utf-8')


def read(name):
    path = os.path.join(ROOT, 'data', 'amino_acid_lab', name)
    with io.open(path, encoding='utf-8', newline='') as fh:
        return list(csv.DictReader(fh))


# Words that mean the food is not, or is not only, skeletal muscle of
# the animal. Written out again here rather than imported.
NOT_MUSCLE = re.compile(
    r'\bliver|\bkidney|\bbrain|\bpancreas|\bspleen|\bthymus|sweetbread'
    r'|\blungs?\b|\bheart|\bgizzard|\btripe\b|chitterling|\btestes\b'
    r'|\bgiblets?\b|separable fat|seam fat|external fat|leaf fat|backfat'
    r'|intermuscular fat|subcutaneous fat|\bsuet\b|\blard\b|tallow'
    r'|salt pork|skin only|\bskin \(|,\s*skin,|,\s*skin$|pork rinds?'
    r'|\bgelatin|mechanically (separated|deboned)|blood sausage|\bcarcass\b'
    r'|\bears\b|\bsnout|\bfeet\b|\btails?\b|\bjowl|\bhocks?\b|\btongue\b'
    # Canadian bacon is cured loin, which is a cut, so it is not caught
    # here. Belly bacon and breakfast strips are.
    r'|(?<!canadian )\bbacon\b|breakfast strips|\bpate\b|liverwurst',
    re.I)

# Words SR uses for muscle with nothing attached. A food at
# muscle_measured=yes must carry one of these, or be one of the few cuts
# whose name already says it is trimmed.
PURE_MUSCLE = re.compile(
    r'separable lean only|\blean only\b|meat only|light meat|dark meat'
    r'|\bcutlet\b',
    re.I)

# Anything added to the food, which has to force basis_differs.
ADDED = re.compile(
    r'water added|added water|added solution|with natural juices'
    r'|pre-basted|\bbrine\b|in broth|with broth|\bcured\b|\bcanned\b'
    r'|\bsmoked\b|\bcorned\b|\bpastrami\b|\bbreaded\b|\bbattered\b'
    r'|, batter\b|, flour\b|\bglazed\b|dehydrated|\bdried\b|\bseasoned\b'
    r'|flavored|barbecue|\bbbq\b|\bteriyaki\b|\bmarinated\b'
    r'|separable lean and fat|\blean and fat\b|meat and skin'
    r'|\bground\b|\bcrumbles\b|\bpatt(y|ies)\b',
    re.I)

# Species a source measured. The leading word of the description has to
# name one for the gate to open.
MEASURED_HEADS = ('beef', 'pork', 'lamb', 'veal', 'chicken', 'turkey',
                  'canadian bacon', 'ham', 'pork loin', 'beef composite',
                  'turkey breast', 'turkey from whole', 'turkey thigh',
                  'turkey roast', 'chicken breast')

ANIMAL_GROUPS = {
    'Beef Products', 'Pork Products', 'Lamb, Veal, and Game Products',
    'Poultry Products', 'Sausages and Luncheon Meats',
    'Finfish and Shellfish Products',
}

GAME = re.compile(
    r'\bbison\b|\bbuffalo\b|\bcaribou\b|\bdeer\b|\belk\b|\bmoose\b'
    r'|\bantelope\b|\bbeaver\b|\bbear\b|\bboar\b|\bhorse\b|\brabbit\b'
    r'|\bsquirrel\b|\bmuskrat\b|\bopossum\b|\braccoon\b|\bseal\b'
    r'|\bwhale\b|\bgoat\b|game meat', re.I)


def main():
    foods = {r['fdc_id']: r for r in read('foods.csv')}
    classes = read('tissue_classes.csv')
    fails = []

    def fail(row, why):
        fails.append('%s  %s\n      %s' % (row['fdc_id'], why,
                                           row['description']))

    if len(classes) != len(foods):
        print('row count %d does not match foods.csv %d'
              % (len(classes), len(foods)))
        return 1

    counts = {}
    for row in classes:
        food = foods.get(row['fdc_id'])
        if food is None:
            fail(row, 'fdc_id is not in foods.csv')
            continue
        if food['description'] != row['description']:
            fail(row, 'description does not match foods.csv')
        desc = row['description']
        gate = row['muscle_measured']
        counts[gate] = counts.get(gate, 0) + 1

        # 1. Nothing that names a non-muscle tissue may carry a muscle
        #    measurement at all.
        if gate != 'no' and NOT_MUSCLE.search(desc):
            fail(row, 'gate is %s but the name says non-muscle tissue' % gate)

        # 2. An open gate needs a measured species in the leading word.
        if gate != 'no':
            head = desc.split(',')[0].strip().lower()
            if head not in MEASURED_HEADS:
                fail(row, 'gate is %s but the leading word is "%s"'
                          % (gate, head))
            if GAME.search(desc):
                fail(row, 'gate is %s but the name says game meat' % gate)

        # 3. yes means SR says muscle and nothing else, and nothing added.
        if gate == 'yes':
            if not PURE_MUSCLE.search(desc):
                fail(row, 'gate is yes but no "lean only" or "meat only"')
            if ADDED.search(desc):
                fail(row, 'gate is yes but something was added: %s'
                          % ADDED.search(desc).group(0))
            if row['tissue_class'] != 'skeletal_muscle':
                fail(row, 'gate is yes but tissue is %s'
                          % row['tissue_class'])

        # 4. basis_differs has to say why.
        if gate == 'basis_differs' and not row['note'].strip():
            fail(row, 'gate is basis_differs with no note')

        # 5. Only skeletal muscle carries a cut or a trim.
        if row['tissue_class'] != 'skeletal_muscle':
            if row['muscle_cut'] or row['trim']:
                fail(row, 'non-muscle row carries a cut or trim')
            if gate != 'no':
                fail(row, 'non-muscle row has gate %s' % gate)

        # 6. A food outside the animal groups is never animal tissue
        #    here, apart from the gelatin the overrides name.
        if (food['food_group'] not in ANIMAL_GROUPS
                and row['tissue_class'] not in
                ('not_animal_tissue', 'mixed_animal', 'connective')):
            fail(row, 'group "%s" but tissue %s'
                      % (food['food_group'], row['tissue_class']))

    print('rows %d   %s' % (len(classes), counts))
    if fails:
        print('\n%d problems:\n' % len(fails))
        for line in fails[:60]:
            print('  ' + line)
        return 1
    print('no problems')
    return 0


if __name__ == '__main__':
    sys.exit(main())
