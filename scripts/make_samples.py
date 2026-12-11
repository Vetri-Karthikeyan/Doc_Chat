import sys
from reportlab.lib.pagesizes import A4
from reportlab.platypus import SimpleDocTemplate, Paragraph, Table, TableStyle, Spacer, PageBreak
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.lib import colors
out = sys.argv[1]
def build(path, version, price_q3, leave_days):
    ss = getSampleStyleSheet()
    def footer(c, d):
        c.setFont("Helvetica", 8); c.drawString(40, 20, f"Acme Corp Confidential - Page {d.page}")
    doc = SimpleDocTemplate(path, pagesize=A4)
    s = [Paragraph(f"Acme Employee Handbook v{version}", ss["Title"]),
         Paragraph("1. Leave Policy", ss["Heading2"]),
         Paragraph(f"Full-time employees are entitled to {leave_days} days of paid annual leave per calendar year. Unused leave of up to 5 days may be carried over to the next year with manager approval.", ss["Normal"]),
         Paragraph("2. Regional Sales", ss["Heading2"])]
    data = [["Region","Q1 Revenue","Q2 Revenue","Q3 Revenue","Growth"]]
    for i,r in enumerate(["North","South","East","West","Central"]*6):
        data.append([f"{r}-{i}", f"${1000+i*37:,}", f"${1100+i*41:,}", price_q3 if i==7 else f"${1200+i*43:,}", f"{3+i%7}%"])
    t = Table(data); t.setStyle(TableStyle([("GRID",(0,0),(-1,-1),0.5,colors.grey)]))
    s += [t, PageBreak(), Paragraph("3. Remote Work", ss["Heading2"]),
          Paragraph("Employees may work remotely up to three days per week. Requests for fully remote arrangements must be approved by the VP of People.", ss["Normal"]),
          PageBreak(), Paragraph("4. Expenses", ss["Heading2"]), Paragraph("Meals during travel are reimbursed up to $60 per day.", ss["Normal"])]
    doc.build(s, onFirstPage=footer, onLaterPages=footer)
build(f"{out}/handbook_v1.pdf", 1, "$9,999", 18)
build(f"{out}/handbook_v2.pdf", 2, "$7,777", 22)
