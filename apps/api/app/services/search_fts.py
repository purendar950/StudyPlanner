"""Optional candidate index over the immutable question snapshot.

Both stems and expanded terms are space-delimited by the snapshot builder.
The original SQL predicates still decide which rows match and how they rank.
"""
import re
import sqlite3

VERSION = 1
TABLE = "question_fts_v1"


def rebuild(db: sqlite3.Connection) -> None:
    """Build after VACUUM, which can change the implicit question rowids."""
    db.execute(f"DROP TABLE IF EXISTS {TABLE}")
    # ascii treats non-ASCII code points (including Hindi marks) as token
    # characters. Retain decimal points and the operators from _TOKEN too.
    db.execute(f"""CREATE VIRTUAL TABLE {TABLE} USING fts5(
        stem, terms, content='questions', content_rowid='rowid',
        detail=none, columnsize=0, tokenize="ascii tokenchars '_+%/=<>^.-'"
    )""")
    db.execute(f"INSERT INTO {TABLE}({TABLE}) VALUES ('rebuild')")
    db.execute(f"INSERT INTO {TABLE}({TABLE}) VALUES ('optimize')")
    # rank=1 also compares every posting with its external content.
    db.execute(f"INSERT INTO {TABLE}({TABLE},rank) VALUES ('integrity-check',1)")


def expression(groups):
    """OR of (terms, minimum hits) groups, allowing extra candidates only."""
    alternatives = []
    for terms, required in groups:
        # Never pass raw user input as FTS syntax, including quotes or stars.
        safe = sorted((t for t in terms if re.fullmatch(r"[\w\u0900-\u097f.+%×÷/=<>^−-]+", t)),
                      key=lambda t: (-len(t), t))
        missing = len(terms) - required
        if len(safe) <= missing:
            return None
        # A group permitting k misses must hit at least one of any k+1
        # distinct terms. Prefer longer anchors to keep candidate sets small.
        anchors = safe[:missing+1] if missing else safe[:8]
        op = " OR " if missing else " AND "
        alternatives.append("(" + op.join(f'"{t}"' for t in anchors) + ")")
    return " OR ".join(alternatives) or None


def execute(db, query, args, groups, *, by_source=False):
    match = expression(groups)
    if match:
        # All accelerated paths already have a WHERE clause. Keep SQLite's
        # original src_idx order for chat constrained to a set of papers.
        order = "src,rowid" if by_source else "rowid"
        narrowed = (f"{query} AND rowid IN (SELECT rowid FROM {TABLE} WHERE {TABLE} MATCH ?)"
                    f" ORDER BY {order}")
        try:
            return db.execute(narrowed, (*args, match))
        except sqlite3.OperationalError:
            # Older snapshots and builds without FTS5 use the original scan.
            pass
    return db.execute(query, args)


def verify(db: sqlite3.Connection) -> None:
    """Compare actual term and phrase results before publishing a snapshot."""
    for column, text in (("stem", "discount"), ("terms", "synonym"), ("stem", "छूट")):
        sql = f"SELECT rowid FROM questions WHERE instr({column},?)"
        args = (" " + text + " ",)
        expected = db.execute(sql + " ORDER BY rowid", args).fetchall()
        # No fallback here. A broken candidate index must stop publication.
        rows = db.execute(
            sql + f" AND rowid IN (SELECT rowid FROM {TABLE} WHERE {TABLE} MATCH ?) ORDER BY rowid",
            (*args, expression([({text}, 1)])),
        ).fetchall()
        if rows != expected:
            raise ValueError(f"FTS5 coverage mismatch in {column}")
