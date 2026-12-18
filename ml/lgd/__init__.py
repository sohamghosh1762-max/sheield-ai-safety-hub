"""
SHEield AI — Local Government Directory (LGD) Reference & Crosswalk Package.

Note: LGD is an administrative reference directory (identifiers, hierarchy,
and lineage), NOT a supervised crime-prediction dataset.
"""

from .preprocessing import (
    load_and_preprocess_lgd,
    normalize_admin_name,
    parse_nullable_int,
    write_lgd_audit_and_cleaned,
)

__all__ = [
    "load_and_preprocess_lgd",
    "normalize_admin_name",
    "parse_nullable_int",
    "write_lgd_audit_and_cleaned",
]
