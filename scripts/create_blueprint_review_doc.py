from docx import Document
from docx.shared import Inches, Pt, RGBColor
from docx.enum.section import WD_ORIENT
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.table import WD_TABLE_ALIGNMENT, WD_CELL_VERTICAL_ALIGNMENT
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.enum.style import WD_STYLE_TYPE
from docx.enum.section import WD_SECTION
from pathlib import Path

OUT = Path('/home/ubuntu/RyzeFramework/docs/blueprint-comparison-review.docx')

def set_cell_shading(cell, fill):
    tcPr = cell._tc.get_or_add_tcPr()
    shd = tcPr.find(qn('w:shd'))
    if shd is None:
        shd = OxmlElement('w:shd')
        tcPr.append(shd)
    shd.set(qn('w:fill'), fill)

def set_cell_margins(cell, top=80, start=90, bottom=80, end=90):
    tc = cell._tc
    tcPr = tc.get_or_add_tcPr()
    tcMar = tcPr.first_child_found_in('w:tcMar')
    if tcMar is None:
        tcMar = OxmlElement('w:tcMar')
        tcPr.append(tcMar)
    for m, v in [('top', top), ('start', start), ('bottom', bottom), ('end', end)]:
        node = tcMar.find(qn(f'w:{m}'))
        if node is None:
            node = OxmlElement(f'w:{m}')
            tcMar.append(node)
        node.set(qn('w:w'), str(v))
        node.set(qn('w:type'), 'dxa')

def set_repeat_table_header(row):
    trPr = row._tr.get_or_add_trPr()
    tblHeader = OxmlElement('w:tblHeader')
    tblHeader.set(qn('w:val'), 'true')
    trPr.append(tblHeader)

def add_page_field(paragraph):
    run = paragraph.add_run()
    fldChar1 = OxmlElement('w:fldChar'); fldChar1.set(qn('w:fldCharType'), 'begin')
    instrText = OxmlElement('w:instrText'); instrText.set(qn('xml:space'), 'preserve'); instrText.text = ' PAGE '
    fldChar2 = OxmlElement('w:fldChar'); fldChar2.set(qn('w:fldCharType'), 'end')
    run._r.append(fldChar1); run._r.append(instrText); run._r.append(fldChar2)

def add_rich(paragraph, text, size=9.2, bold=False, color=None):
    # Small inline Markdown cleanup for readability.
    import re
    parts = re.split(r'(\*\*[^*]+\*\*|`[^`]+`)', text)
    for part in parts:
        if not part: continue
        r = paragraph.add_run(part[2:-2] if part.startswith('**') and part.endswith('**') else part[1:-1] if part.startswith('`') and part.endswith('`') else part)
        r.font.name = 'Aptos'
        r.font.size = Pt(size)
        r.bold = bold or (part.startswith('**') and part.endswith('**'))
        if part.startswith('`') and part.endswith('`'):
            r.font.name = 'Consolas'
        if color:
            r.font.color.rgb = RGBColor(*color)
    return paragraph

def add_cell_text(cell, text, header=False):
    cell.text = ''
    p = cell.paragraphs[0]
    p.paragraph_format.space_after = Pt(2)
    p.paragraph_format.line_spacing = 1.05
    add_rich(p, text, size=8.2 if not header else 8.5, bold=header, color=(255,255,255) if header else None)
    cell.vertical_alignment = WD_CELL_VERTICAL_ALIGNMENT.TOP
    set_cell_margins(cell)

def add_table(doc, headers, rows, widths):
    table = doc.add_table(rows=1, cols=len(headers))
    table.style = 'Table Grid'
    table.alignment = WD_TABLE_ALIGNMENT.CENTER
    table.autofit = False
    hdr = table.rows[0]
    set_repeat_table_header(hdr)
    for i, h in enumerate(headers):
        hdr.cells[i].width = Inches(widths[i])
        set_cell_shading(hdr.cells[i], '1F4E79')
        add_cell_text(hdr.cells[i], h, header=True)
    for ridx, row in enumerate(rows):
        cells = table.add_row().cells
        for i, value in enumerate(row):
            cells[i].width = Inches(widths[i])
            if ridx % 2 == 1:
                set_cell_shading(cells[i], 'EAF1F8')
            add_cell_text(cells[i], value)
    doc.add_paragraph().paragraph_format.space_after = Pt(1)
    return table

def add_bullet(doc, text, number=None):
    p = doc.add_paragraph(style='List Number' if number is not None else 'List Bullet')
    p.paragraph_format.space_after = Pt(5)
    p.paragraph_format.line_spacing = 1.08
    add_rich(p, text, size=10.2)

# Document setup
doc = Document()
sec = doc.sections[0]
sec.orientation = WD_ORIENT.LANDSCAPE
sec.page_width, sec.page_height = sec.page_height, sec.page_width
sec.top_margin = Inches(0.65); sec.bottom_margin = Inches(0.65)
sec.left_margin = Inches(0.65); sec.right_margin = Inches(0.65)

styles = doc.styles
styles['Normal'].font.name = 'Aptos'; styles['Normal'].font.size = Pt(10.2)
styles['Normal']._element.rPr.rFonts.set(qn('w:eastAsia'), 'Aptos')
for name, size, color in [('Title', 24, '1F4E79'), ('Heading 1', 17, '1F4E79'), ('Heading 2', 13, '2F5597')]:
    st = styles[name]; st.font.name = 'Aptos Display' if name == 'Title' else 'Aptos'; st.font.size = Pt(size); st.font.bold = True; st.font.color.rgb = RGBColor.from_string(color)

# Title block
p = doc.add_paragraph(style='Title'); p.alignment = WD_ALIGN_PARAGRAPH.CENTER; p.paragraph_format.space_after = Pt(4)
p.add_run('Origin Blueprint versus Implemented Blueprint')
p = doc.add_paragraph(); p.alignment = WD_ALIGN_PARAGRAPH.CENTER; p.paragraph_format.space_after = Pt(12)
r = p.add_run('Review reference and side-by-side comparison'); r.font.name='Aptos'; r.font.size=Pt(14); r.font.italic=True; r.font.color.rgb=RGBColor(89,89,89)

meta = doc.add_table(rows=3, cols=2); meta.style='Light Shading Accent 1'; meta.alignment=WD_TABLE_ALIGNMENT.CENTER; meta.autofit=False
meta_data = [('Review date','2 December 2026'),('Repository branch','feature/mempalace-production-gate'),('Authority boundary','The origin blueprint remains authoritative and unchanged; this document is an implementation-side review aid.')]
for i,(a,b) in enumerate(meta_data):
    meta.cell(i,0).width=Inches(1.7); meta.cell(i,1).width=Inches(8.9); add_cell_text(meta.cell(i,0),a,header=True); set_cell_shading(meta.cell(i,0),'1F4E79'); add_cell_text(meta.cell(i,1),b)
doc.add_paragraph()

p = doc.add_paragraph(); p.paragraph_format.space_after=Pt(8)
add_rich(p, 'Purpose. ', size=10.5, bold=True, color=(31,78,121))
add_rich(p, 'This document presents the implemented blueprint beside the canonical origin blueprint so the owner can review whether any directive, goal, stage boundary, or completion claim has been changed misleadingly. It does not replace, shorten, waive, or silently revise the origin blueprint.', size=10.5)

# Status snapshot
h = doc.add_paragraph(style='Heading 1'); h.add_run('Current stage status snapshot')
status_rows = [
    ('Stage 1 — Foundation and execution engine','PARTIAL — closed for sequencing','General authorized planning/execution, complete Stage 1 acceptance, and full intended-environment evidence remain open.'),
    ('Stage 2 — Identity and advanced memory','CLOSED WITH OWNER APPROVAL for documented signoff scope','Evidence limitations remain; this is not a claim that every production-corpus, semantic, deletion, or normal-profile condition passed.'),
    ('Stage 3 — Autonomous skills and self-recovery','INCOMPLETE','Correction-to-capability-gap work and bounded work packages do not equal runtime skill activation, production rollback, or full watchdog acceptance.'),
    ('Stage 4 — Master–Slave duplication and memory branching','NOT IMPLEMENTED / DESIGN ONLY','Export, Git history, or a MemPalace projection is not a Master–Slave copy.')
]
add_table(doc, ['Origin stage','Implemented status','Boundary that remains'], status_rows, [2.55,2.65,5.55])

h = doc.add_paragraph(style='Heading 1'); h.add_run('Overall structure side by side')
rows = [
('Part A — Project Overview: a personal, general-purpose, goal-driven agent that understands objectives, plans, selects models/tools, executes authorized operations, processes files/data, maintains memory, develops skills, recovers, and eventually creates Master/Slave copies.','Project boundary: a single-owner, localhost-only Windows foundation with dashboard, SQLite, optional OpenCode/FreeLLMAPI chat, optional Telethon bridge, bounded files, memory governance, and staged evidence.','PRESERVE: the general-purpose agent remains the end goal. CHANGE: dashboard and Telegram are communication/operator surfaces; Telegram is not the core capability, and the current foundation is not the finished agent.','The broad goal is NOT delivered. A text reply, bounded file path, memory test, or package test must not be described as completion of Part A.'),
('Part B — Stage 1: Foundation & Execution Engine: Telegram user-account worker, OpenCode, FreeLLMAPI, Python support, Git, controlled lifecycle, permission levels, result validation, logging, and verified authorized task execution.','Stage 1 implementation: local authentication, SQLite/task lifecycle, logging, bounded safe actions, file storage, OpenCode/FreeLLMAPI route, Telethon worker/API, same-owner dashboard sessions, bounded file analysis/delivery, Windows install/update/backup helpers, and evidence registers.','PRESERVE: receive → authenticate → interpret → plan → select model/tools → check permission → execute → monitor → validate → record → return. CHANGE: local dashboard and bounded server-side routes are added; Telegram remains a bridge. The removed 24-hour analysis guard is not an origin-goal change; separate 30-day retention remains.','PARTIAL — closed for sequencing, not complete. General authorized tool planning/execution, full Stage 1 acceptance, and complete intended-environment evidence remain open.'),
('Part C — Stage 2: Identity & Advanced Memory: System, Experience, and Personal Memory; secondary classifications; provenance; duplicate/conflict handling; source preservation; contextual retrieval; export and restoration.','Stage 2 implementation: owner-scoped SQLite-authoritative memory/identity governance, five secondary types, protected System Memory, versioning/lifecycle, restricted retrieval, duplicate/conflict review, export/restore, session summaries, and approved natural-language correction/lesson capture. MemPalace is optional and rebuildable, not authoritative.','PRESERVE: the three categories, five types, owner scope, provenance, append-first/versioned history, explicit approval, source preservation, duplicate/conflict review, export, and restore. CHANGE: SQLite is the current authority; correction-and-lesson capture is a Stage 2-to-Stage 3 bridge, not a new Stage 3 criterion.','CLOSED WITH OWNER APPROVAL for documented signoff scope, with evidence limitations retained. This does not claim every production-corpus, semantic, deletion, or normal-profile condition passed.'),
('Part D — Stage 3: Autonomous Skills & Self-Recovery: Core/Evolving Skills, protected revision lifecycle, configuration separation, backups, controlled deployment/rollback, independent watchdog, crash detection, recovery, notification, and incident recording.','Stage 3 work packages: protected skill-registry metadata/validation, source-package/configuration boundaries, bounded deployment/rollback simulations, watchdog timing/IPC research, and the owner-correction learning bridge that supplies capability-gap signals.','PRESERVE: controlled revision, backup, isolated testing, validation, approval, promotion, monitoring, rollback, and independent recovery boundaries. CHANGE: work packages are bounded slices; the correction bridge does not replace an origin criterion. No automatic skill mutation or unrestricted write access is implied.','INCOMPLETE. Runtime skill activation, real process supervision, crash recovery, production rollback, and full watchdog acceptance are not established.'),
('Part E — Stage 4: Master–Slave System, Duplication, Migration & Memory Branching: complete copy to external storage, Master/Slave selection, unique identity/lineage, independent operation, separate branches, approved synchronization, conflict handling, RUN/STOP, and safe restoration.','Stage 4 implementation map: design-only references, portable JSON/export groundwork, and preserved unresolved decisions.','PRESERVE: whole-system duplication, identity lineage, independent local state, memory branches, approved exchange, privacy, conflict safety, offline queueing, and safe lifecycle. CHANGE: none of the groundwork is treated as Stage 4 implementation or acceptance substitute.','NOT IMPLEMENTED / DESIGN ONLY. A JSON export, Git history, or MemPalace projection is not a Master/Slave copy.'),
('Part F — Implementation Sequence: finish and test each stage before considering it operational, then implement synchronization.','Implemented sequencing rule: maintain stage-specific gates and evidence classes while allowing owner-directed planning or bounded work to proceed before every earlier stage is fully closed.','PRESERVE: no stage may be declared complete without its own acceptance tests. CHANGE: “closed for sequencing” means work may continue; it does not mean origin criteria passed or were waived.','Stage status must continue to distinguish sequencing permission from completion.'),
('Part G — Unresolved Technical Decisions: OpenCode configuration, gateway/model, memory platform, database/retrieval, reporting, Stage 3 configuration/backup/watchdog, and Stage 4 copy/security/synchronization decisions.','Decision register: SQLite authority, optional MemPalace projection, bounded OpenCode tools/routes, local retention, owner approval, and Windows packaging choices are documented as scoped decisions; remaining unresolved decisions stay visible.','PRESERVE: unresolved decisions cannot be treated as finalized merely because a design or adapter exists. CHANGE: a selected bounded choice is local evidence, not permission to expand scope or claim the whole origin architecture complete.','Decisions are closed only for their explicitly stated scope and evidence class.'),
('Part H — Governing Implementation Principles: recovery points, configuration/secret separation, Git, memory backup, testing, last-known-good preservation, independent watchdog, provenance, external permissions, result verification, records, and no premature completion.','Implementation safety rules: owner scoping, deny-all or bounded tool defaults, fail-closed validation, private backups, source/package exclusion rules, evidence taxonomy, approval gates, and explicit historical-result preservation.','PRESERVE: all governing principles. CHANGE: local Windows, dashboard/Telegram bridge, and evidence-class wording narrows execution safely and does not weaken origin principles.','These principles remain non-negotiable across all stages.')
]
add_table(doc, ['Origin blueprint structure','Implemented-blueprint counterpart','Preserve / change reference','Current status and non-equivalence warning'], rows, [2.55,2.65,2.75,2.8])

h = doc.add_paragraph(style='Heading 1'); h.add_run('Stage criteria and implementation status')
rows2 = [
('Stage 1','A functional authorized task agent, not merely a chatbot; OpenCode/model connectivity; files; delivery; permissions; logging; errors; validation.','Local dashboard continuity, owner-scoped sessions, file upload/analysis/delivery boundaries, Telegram bridge, 30-day retention, and shared conversation context across communication methods.','These are implementation details and bounded extensions. They do not remove the origin general-execution requirement.'),
('Stage 2','Persistent identity and useful structured memory with source/provenance, retrieval, duplicate/conflict handling, export, and restoration.','SQLite-authoritative governance, owner corrections requiring approval, session-summary memory, and optional rebuildable MemPalace projection.','The correction loop and projection adapter support the origin design; neither replaces Stage 2 criteria or authorizes silent learning.'),
('Stage 3','Controlled skill evolution and independent recovery.','Registry/configuration/deployment research and bounded slices, plus a correction-to-capability-gap bridge.','The bridge is supporting architecture only. It is not a new completion criterion and does not make Stage 3 complete.'),
('Stage 4','Independent Master/Slave copies and controlled memory branching/synchronization.','Export and package-boundary groundwork only.','No Stage 4 completion claim is permitted.')
]
add_table(doc, ['Origin stage','What the origin requires','What implementation currently adds or changes','Review conclusion'], rows2, [1.1,3.0,3.2,3.45])

h = doc.add_paragraph(style='Heading 1'); h.add_run('Safeguards against misleading wording')
p = doc.add_paragraph(); p.paragraph_format.space_after=Pt(7); add_rich(p, 'These interpretations are explicit safeguards for future implementation and review:', size=10.5)
for t in [
'Telegram is a bridge, not the capability itself. The origin names Telegram as the initial interface. The implemented design adds the dashboard as another owner communication surface and treats both as paths into the same owner-scoped Ryze conversation/session context. This does not split the system into separate Telegram and dashboard brains, and it does not change the origin execution goal.',
'The 24-hour analysis rule is removed. Retained readable files may be analyzed when the owner requests it through the owner conversation. This does not remove the separate 30-day local retention/deletion policy, file-size/type limits, same-chat protections, or untrusted-content boundary.',
'The correction-and-lesson bridge is not an invented Stage 3 criterion. Origin Stage 2 includes user corrections and lessons learned in Experience Memory; origin Stage 3 requires capability-gap identification and controlled Evolving Skills. The bridge connects those requirements while preserving the explicit Stage 3 completion bullets.',
'Bounded tools are not general autonomous execution. A registry, executor, or allowlisted local operation may be implemented and tested without claiming that arbitrary OpenCode tools, unrestricted file access, shell execution, credentials, or external actions are enabled.',
'MemPalace is not silently promoted to authority. SQLite remains canonical unless a separately reviewed decision changes that boundary. Projection, derived search, automatic capture, and broad provider writes remain independently gated.',
'Stage closure is scoped. “Stage 1 partial for sequencing” and “Stage 2 closed with owner approval” refer to the exact evidence and signoff scopes recorded in the linked documents. They do not mean that the complete four-stage personal AI agent exists.',
'Evidence classes remain separate. Repository tests, synthetic tests, disposable-Windows tests, owner-reported results, and full intended-environment acceptance cannot be merged into one undifferentiated PASS.'
]: add_bullet(doc, t)

h = doc.add_paragraph(style='Heading 1'); h.add_run('Review rule for future changes')
p = doc.add_paragraph(); p.paragraph_format.space_after=Pt(8)
add_rich(p, 'Before changing an implementation directive, update the implementation-side comparison with: ', size=10.5)
add_rich(p, 'the exact origin section affected; whether the change preserves, narrows, extends, or defers the requirement; the evidence class; the remaining boundary; and whether the stage completion criteria remain unchanged.', size=10.5, bold=True)
add_rich(p, ' Never edit the origin blueprint to make an implementation appear more complete.', size=10.5)

h = doc.add_paragraph(style='Heading 1'); h.add_run('Owner review checklist')
for t in [
'Does the implemented counterpart preserve the origin goal, architecture, and stage separation?',
'Is every implementation extension clearly identified as a preserve, narrow, extend, or defer decision?',
'Are current status words scoped to their evidence and signoff boundaries rather than implying whole-system completion?',
'Are bounded tools, communication bridges, memory projections, and test packages kept distinct from general autonomy or authoritative memory?',
'Are unresolved technical decisions and missing intended-environment evidence still visible?',
'Does the origin blueprint remain unchanged and authoritative?'
]: add_bullet(doc, t)

p = doc.add_paragraph(); p.paragraph_format.space_before=Pt(4); p.paragraph_format.space_after=Pt(8)
add_rich(p, 'Review conclusion. ', size=10.5, bold=True, color=(31,78,121))
add_rich(p, 'The implemented blueprint is an evolving, owner-scoped foundation that preserves the origin blueprint’s direction while adding bounded local implementation detail. The comparison does not claim that the complete four-stage RyzeFramework agent has been delivered.', size=10.5)

p = doc.add_paragraph(); p.paragraph_format.space_before=Pt(12); p.paragraph_format.space_after=Pt(0)
add_rich(p, 'Source file: ', size=9.2, bold=True, color=(89,89,89)); add_rich(p, 'docs/blueprint-implementation.md. The source Markdown and docs/origin-blueprint.md remain unchanged by creation of this Word review copy.', size=9.2, color=(89,89,89))

# Footer with live page number
footer = sec.footer.paragraphs[0]; footer.alignment = WD_ALIGN_PARAGRAPH.CENTER
r = footer.add_run('RyzeFramework blueprint review  •  Page '); r.font.name='Aptos'; r.font.size=Pt(8); r.font.color.rgb=RGBColor(100,100,100)
add_page_field(footer)

# Core properties
doc.core_properties.title = 'Origin Blueprint versus Implemented Blueprint — Review Reference'
doc.core_properties.subject = 'Side-by-side review of the RyzeFramework origin and implemented blueprints'
doc.core_properties.author = 'RyzeFramework'
doc.core_properties.comments = 'Origin blueprint remains authoritative and unchanged.'

doc.save(OUT)
print(OUT)
