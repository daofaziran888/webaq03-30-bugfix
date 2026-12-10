import json
from playwright.sync_api import sync_playwright
qc=[]
for i in range(1,310):
    qc.append({"id":i,"status":"已确认","pending":False,"abnormal":False,"质控编号":f"QC-{i:04d}","标称值":"100","实测值":"100","登记编号":f"QC-{i:04d}","负责人":"质控员","生效版本":"v1","附注":"常规质控"})
qc.append({"id":310,"status":"已确认","pending":False,"abnormal":False,"质控编号":"QC-1","标称值":"0","实测值":"112","登记编号":"QC-1","负责人":"质控员","生效版本":"v1","附注":"基准缺失"})
init="window.localStorage.setItem('lab-analysis-desk:entries', %s);"%json.dumps(json.dumps({"qc":qc},ensure_ascii=False))
with sync_playwright() as p:
    b=p.chromium.launch(executable_path="/usr/bin/chromium",args=["--no-sandbox"])
    pg=b.new_page(viewport={"width":390,"height":844})
    pg.add_init_script(init)
    pg.goto("http://127.0.0.1:4173/qc",wait_until="networkidle")
    m=pg.evaluate("""() => {
      const btn=document.querySelector("[data-testid='action-310-记录质控']");
      const row=document.querySelector("[data-testid='row-310']");
      const r=btn.getBoundingClientRect(), rr=row.getBoundingClientRect();
      return {btnTop:r.top+scrollY, btnCenter:r.top+scrollY+r.height/2, btnBottom:r.bottom+scrollY,
              rowTop:rr.top+scrollY, rowH:rr.height, rowBottom:rr.bottom+scrollY,
              docH:document.documentElement.scrollHeight, bodyH:document.body.scrollHeight,
              btnOffsetTop: btn.offsetTop, rowOffsetTop: row.offsetTop};
    }""")
    print(json.dumps(m,ensure_ascii=False,indent=1))
    b.close()
