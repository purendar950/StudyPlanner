"""Build the Maths PYQ topic corrections. Source papers stay immutable.

Run python scripts/index_maths_topics.py [--report directory] after a bank refresh.
The output only records changes. Original IDs, answers and paper order are preserved.
"""
import argparse
import collections
import csv
import json
import re
from pathlib import Path

WEB = Path(__file__).resolve().parents[1] / 'apps/web'
APP = WEB / 'src/app/maths-pyqs'
TRIG = 'Trigonometry'
SPEED = 'Time Speed and Distance'
PL = 'Profit and Loss'
RATIO = 'Ratio and Proportion'
PERCENT = 'Percentage'
AREA = 'Mensuration (2D)'
VOLUME = 'Mensuration (3D)'
DI = 'Data Interpretation (DI)'
GEO = 'Geometry'
SETS = 'Set Relation and Function'
SIMP = 'Simplification and Approximation'
STATS = 'Elementary Statistics'
TRAIN = 'Problems on Trains'
MISC = 'Miscellaneous'
NUM = 'Number System'
DIS = 'Discount'
SOLID = r'\b(?:cuboids?|cubes?|prisms?|cones?|hemispheres?|spheres?|cylinders?|frustum|pyramids?|volumes?|tank|rhombic dodecahedron|cubical|conical|spherical|cylindrical|solid|hollow|surface area|room|box)\b'
MEASURE = r'length of (?:the |an )?arc|arc length|area|perimeter|circumference|fenc(?:e|ing)|cost of (?:paint|floor)|region|square (?:units|metre|meter)|sq\.|cm²|m²'
PLANE = r'triangle|angle|rectangle|rectangular|circular|hexagon|polygon|trapezium|square|quadrilateral|rhombus|inscribed|tangent|circle|parallelogram|chord|intersect|circumradius|radius|diameter|diagonal|median of|orthocent|incent|parallel lines'
TRADE = r'\b(?:profit\w*|gains?|los[tes]\w*|selling price|cost price|resells?|sold|sells|c\.?p\.?|s\.?p\.?)\b'
OFFER = r'discount|rebate|marked|list price|printed price|mark(?:s|ing)? up|mark-?up|tagged price|labelled price|catalogue price|price tag|% (?:off|reduction)|gets? \d+ \w* ?free'
CHART = r'bar[- ](?:chart|graph|diagram)|pie[- ]?(?:graph|chart|diagram)|line (?:graph|chart)|(?:given|following|below|the) (?:table|chart|graph|histogram)|table (?:below|shows)|data (?:given|provided) (?:in|below)|study the (?:following|given) (?:diagram|information|data)|population densit|(?:students|investment|production|vehicles).*(?:college|company|sectors|metros)|(?:company|college|sectors|metros).*(?:students|investment|production|vehicles)'
MATH = r'\b(?:sin|cos|tan|cot|sec|cosec|csc)(?:[abcdxyz]?[\d²³θ( }]|\b)'
TIME = r'\b(?:speed|km/?ph|km/h|km/hr|kmph|metres per second|average velocity|m/s\b)'
# Interpret only clear signals in questions that lack a useful chapter tag.
UNTAGGED = [
    (r'angular displacement', TRIG),
    (r'production of both companies|statistics students|vehicles .*cities|each applicant has to submit', DI),
    (r'computer was hired|price of commodity|divided among', RATIO),
    (r'pole is coloured', SIMP),
    (r'\b(?:switch(?:ed)? (?:on|off)|minutes and seconds)\b', MISC),
    (r'\b(?:odd numbers|even numbers|integers|divisors|trailing zeros?|vulgar fraction)\b', NUM),
    (r'bells.*interval|traffic lights|pendulum.*strikes|(?:greatest|largest|maximum).*length|ropes.*pieces|largest number.*divide', 'LCM and HCF'),
    (r'set notation|venn diagram|(?:people|students|teachers).*(?:both|maths and history|mathematics or physics|took biology)', SETS),
    (r'\btask\b.*days|days.*task', 'Time and Work'),
    (r'\b(?:divided among|distributes? .*gifts|divide .*people|petrol|calories|seven times the number|out of .*students|three-fifth)\b', RATIO),
    (r'complete the series|fill.*series', 'Number Series'),
    (r'shakes? hand', 'Permutation and Combination'),
    (r'distance between the points|vertices of a square|diagonal of a square', GEO),
    (r'cubical|cu\.cm|height of a room|cylindrical', VOLUME),
    (r'\b(?:sum of two numbers|numerator.*denominator|log\s*\(|electricity bill|cost of .* and .*cost of)', 'Algebra'),
    (r'\btan[abc]\b', TRIG),
    (r'\b(?:fractions?|multiply)\b|÷|\\div', SIMP),
    (CHART, DI), (r'angle of (?:elevation|depression)|shadow of', 'Height and Distance'),
    (r'(?:upstream|downstream|still water|speed of (?:the )?(?:stream|current))', 'Boat and Stream'),
    (r'\btrains?\b.*(?:pass|cross|platform|bridge|tunnel|pole)', TRAIN),
    (r'\bpipe[s]?\b.*(?:fill|empty|water|tank|cistern)|leak.*tank', 'Pipe and Cistern'),
    (r'compound(?:ed)? (?:interest|annually|yearly|half)', 'Compound Interest (CI)'),
    (r'simple interest', 'Simple Interest (SI)'), (r'probability', 'Probability'),
    (r'\bages?\b.*(?:years?|ratio)|years? (?:ago|hence).*age\b', 'Age Problems'),
    (r'\b(?:l\.?c\.?m|h\.?c\.?f|gcd)\b|common (?:divisor|factor|multiple)', 'LCM and HCF'),
    (r'mean proportional|(?:third|fourth) proportional', RATIO),
    (r'partnership|partners? invest', 'Partnership'),
    (r'mixture|alloy|(?:milk.*water|water.*milk)', 'Mixture and Alligation'),
    (OFFER, DIS), (TRADE, PL), (TIME, SPEED),
    (r'\bwork\b.*(?:days?|hours?)|(?:days?|hours?).*(?:work|job)|efficien(?:cy|t)', 'Time and Work'),
    (r'\b(?:mode|median|variance|standard deviation|frequency distribution)\b', STATS),
    (r'\baverage\b|arithmetic mean|the mean of', 'Average'),
    (r'\b(?:a\.?p\.?|g\.?p\.?)\b.*term|(?:arithmetic|geometric) progression', 'Progression'),
    (r'(?:missing|wrong|next).*(?:number|term).*(?:sequence|series)', 'Number Series'),
    (r'venn diagram|set of (?:all|integers)|\bf\s*\(x\)', SETS),
    (MATH, TRIG),
    (r'\b(?:divisib|remainder|prime number|unit digit|least number|greatest number|factor of|natural number|perfect square|rational number)', NUM),
    (r'polynomial|quadratic|equation|[abcxyz]\s*[²³^]|[abcxyz]\s*[-+*/=]\s*[abcxyz0-9]', 'Algebra'),
    (r'percent|%', PERCENT), (r'ratio|proportion|∶', RATIO),
    (r'simplify|approximate|value of.*\d|evaluate|[\d)]\s*[×÷+]\s*\d', SIMP),
]


def related_discount():
    """Reviewed SSC Discount groups whose actual method belongs elsewhere."""
    result = {}
    for part in json.loads((APP / 'discount-types.json').read_text()):
        ids = part['ids'] if part['method'] == 'other' else part.get('otherIds', [])
        name = part['title'].lower()
        target = PL
        if 'rectangle' in name:
            target = AREA
        elif 'investment' in name:
            target = 'Partnership'
        elif 'average' in name:
            target = 'Average'
        elif 'coins' in name or 'equivalent quantities' in name or 'identical units' in name:
            target = RATIO
        elif 'mixture' in name:
            target = 'Mixture and Alligation'
        elif re.search('rise|increase|percentage|expenditure|extra quantity', name) and 'profit' not in name:
            target = PERCENT
        for uid in ids:
            result[uid] = target
    return result


RAILWAY_REVIEW = {
    '5e146c53c693b50d0affef34': 'Algebra',  # Matrix addition
    '6277d27ae0ba010c2d3d447f': 'Algebra',  # Zero matrix
    '61557ace91ca4c4b8dc0b2fa': NUM,  # Number families in the options
    '61bc56f1c720280a90689ced': SETS,  # Three overlapping sets
    '61cd3e701da5d2ed4bb42139': SIMP,  # Equivalent fractions
    '61f59078f55ee6fd7466983e': 'Number Series',
    '627ce843c46ced0f27454a91': 'Algebra',  # Linear equation
    '66ac552d0f9f75c56adfa0c3': NUM,  # Count the divisors of 480
    '5979bf5f9ad892224ba6a24f': RATIO,  # Currency conversion
    '5eba7978f60d5d76ccb8a26b': RATIO,  # Unit cost
    '5ebfe503f60d5d399ec583ac': RATIO,
    '5ec2af9df60d5d20a469ee27': RATIO,
    '5ec2b4d7f60d5d641ec62057': 'Algebra',
    '5ee0d08a823eb50d041bed76': PL,
    '6994a77366428bc4c37f4b0d': PERCENT,
}


def destination(old, rec, curated):
    text = rec['q'].lower().replace(r'\%', '%')
    chap, tag = rec['chap'], rec['topic']
    def has(pattern):
        return re.search(pattern, text)
    if old in (DIS, MISC) and rec['id'] in RAILWAY_REVIEW:
        return RAILWAY_REVIEW[rec['id']], 'reviewed question'
    if old == DIS:
        if rec['id'] in curated and not has(OFFER):
            return curated[rec['id']], 'reviewed discount group'
        if not curated and not has(OFFER) and has(TRADE) and not has('free|offered|allow|concession|marked down'):
            return PL, 'ordinary trade without a discount'
        return old, ''
    if old in (TRIG, 'Algebra') and has('ladder|angle of elevation|angle of depression|foot of the tower'):
        return 'Height and Distance', 'right triangle in a height problem'
    if old == DI:
        if chap == 'World Geography' and not has(CHART):
            return (TRAIN if has('train') else SPEED), 'motion question'
        return old, ''
    if chap == TRIG and tag != 'Heights and Distances' and old != AREA:
        return TRIG, tag
    if old == SETS and chap == 'Algebra' and not has(r'\bf\b|a \* b'):
        return 'Algebra', 'algebraic expression'
    if old == 'Average' and (tag == 'Average Speed' or has('average speed|average velocity')):
        return SPEED, 'average speed'
    if old == STATS and tag.startswith('Mean Proportional'):
        return RATIO, tag
    if old == VOLUME and tag == 'Cube and Cube Root' and not has(r'volume|surface|side of|edge of'):
        return NUM, tag
    if old == 'Algebra' and tag == 'Unit Digit' and has(r'unit|last digit|ones digit'):
        return NUM, tag
    if old == 'Simple Interest (SI)' and has('compound interest|compounded'):
        return 'Compound Interest (CI)', 'compound interest'
    if old == 'Percentage' and has(r'equivalent discount|two successive discounts|marked price.*discount'):
        return DIS, 'discount'
    if old == 'Time and Work' and has(r'\b(?:pipes?|cistern)\b.*(?:tank|empt|fill)'):
        return 'Pipe and Cistern', 'inlet or outlet'
    if old in ('Algebra', 'Simplification and Approximation') and has(MATH) and has('sin|tan|cot|sec') and not has('cost|time|percent|distance'):
        return TRIG, 'trigonometric expressions'
    if old == PL and has(OFFER) and not (has(r'weight|weighing|false|dishonest|scale') and not has('discount|marked price')):
        return DIS, 'discount or marked price'
    if old == SPEED and has(r'upstream|downstream|still water'):
        return 'Boat and Stream', 'stream speed'
    if old == SPEED and has(r'\btrain[s]?\b') and has('cross|platform|pole|bridge|tunnel|passes'):
        return TRAIN, 'crossing time'
    if old == VOLUME:
        return old, ''
    if old in (GEO, AREA) or (old == RATIO and chap == 'Mensuration') or old == MISC:
        if old == MISC and has(r'years of age') and has(r'%'):
            return PERCENT, 'percentage of students'
        if old == MISC and has(CHART):
            return DI, 'graph or table'
        if has(SOLID) and (old == AREA and not has(r'\b(?:room|box|floor|wall)\b') or has('volume|surface|cylinder|cone|cuboid|sphere|prism|pyramid|tank|cubic|capacity')):
            return VOLUME, 'solid figure'
        if tag == 'Co-ordinate Geometry':
            return GEO, 'coordinates'
        if has(MEASURE) and (has(PLANE) or old == AREA or chap == 'Mensuration'):
            return AREA, 'plane measurement'
        if ((old == AREA and chap in ('Geometry','Triangles','Circles',TRIG)) or (has(PLANE) and has(r'angle|polygon|triangle|bisector|tangent|parallel line|chord|circle|rhombus|quadrilateral|diagonal'))) and not has('clock|square root|square of|perfect square|pie chart|square number'):
            return GEO, 'geometric property'
    if old == MISC:
        if has('clock|wrong letter|assumptions|conclusions|derivative|differential equation|matrix'):
            return old, ''
        for pattern, target in UNTAGGED:
            if has(pattern):
                return target, 'question wording'
    return old, ''


def build(board):
    data = json.loads((WEB / 'public/maths-pyqs' / (board + '.json')).read_text())
    curated = related_discount() if board == 'ssc' else {}
    moves, audit = collections.defaultdict(list), []
    for topic in data['topicTree']:
        old = topic['name']
        ids = {i for exam in topic['exams'] for year in exam['years'] for mock in year['mocks'] for i in mock['ids']}
        for uid in sorted(ids):
            rec = data['questions'][uid]
            target, why = destination(old, rec, curated)
            if old != target:
                moves[target].append(uid)
                audit.append((board, uid, old, target, why))
    assert set(moves).issubset({t['name'] for t in data['topicTree']})
    assert len(audit) == len({row[1] for row in audit})
    return moves, audit


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--report', type=Path)
    args = parser.parse_args()
    output, rows = {}, []
    for board in ['ssc', 'railway']:
        output[board], changes = build(board)
        rows.extend(changes)
        print(board, len(changes), 'moved')
    (APP / 'topic-moves.json').write_text(json.dumps(output, sort_keys=True, separators=(',', ':')) + '\n')
    if args.report:
        args.report.mkdir(parents=True, exist_ok=True)
        with (args.report / 'topic-moves.csv').open('w', newline='') as f:
            csv.writer(f).writerows([('Board', 'Question ID', 'From', 'To', 'Reason'), *rows])
