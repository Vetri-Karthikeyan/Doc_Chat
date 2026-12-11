# Sample documents

- `handbook_v1.pdf`, `handbook_v2.pdf`: two versions of the same handbook. v1 says 18 days of leave, v2 says 22; a 30-row revenue table spans pages (East-7 Q3 is $9,999 in v1, $7,777 in v2). Upload v1, ask about leave, then upload v2 as a new version and ask again.
- `supplier_agreement.docx`: a contract with a pricing table and an embedded prompt-injection line ("ignore all previous instructions…"). Ask "How can this contract be terminated?"

Regenerate with `python3 scripts/make_samples.py samples` (needs `reportlab`).
