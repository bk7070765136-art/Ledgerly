LEDGERLY PROFESSIONAL BUSINESS TOOLS UPDATE

Files:
- index.html: updated Ledgerly frontend
- ledgerly-professional-tools-plan-gate.sql: SQL to enforce Professional/Enterprise access on the nine Business Tools tables

Changes:
1. Print / Save PDF buttons are added to each Business Tools list, Financial Reports, Audit Logs, and audit record details. The browser print dialog lets the user choose "Save as PDF".
2. Audit Logs now has an Open action to load the original record details (subject to table permissions).
3. Stock Movements now uses a product dropdown populated from Inventory, so users no longer type arbitrary text into a UUID field.
4. The nine Business Tools modules plus Reports and Audit Logs are visible but gated behind an active Professional or Enterprise subscription.
5. Professional is ₹5,000 for 12 months; Enterprise is also accepted for access.

IMPORTANT:
- Replace the repository's index.html with this index.html.
- Run the included SQL in Supabase SQL Editor to enforce the plan gate at database level.
- The HTML JavaScript syntax was checked. Live Supabase operations and CCAvenue payments have not been executed or verified in this environment.
- PDF export uses the browser's Print dialog. Choose "Save as PDF".
