# Legacy JSON audit (2026-12-19, counts only — no private data)

Uploaded Django-export JSON audited locally. ANJAAMVEDHAM is NOT in the JSON
(21 films, 139 drafts mostly test/empty); it exists only as a Bridge catalogue
title, so its metadata/files must be entered/uploaded by the user in the title
workspace — nothing was faked or imported. Mujeeb has 2 legacy accounts and no
payment rows in the JSON, so the ₹50,000+GST paid marking is founder-recorded
via Super Admin → Users & Access → Paid users, not imported.
Mapping rule for any future import: match films by exact title, users by email
only with founder confirmation, never import passwords/payment signatures/
phone/registration numbers, never mark files present from legacy paths alone.
