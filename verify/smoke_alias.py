import json
from playwright.sync_api import sync_playwright
KEY="lab-analysis-desk:entries"
qc=[{"id":i,"status":"已确认","pending":False,"abnormal":False,"质控编号":f"QC-{i:04d}","标称值":"100","实测值":"100","登记编号":f"QC-{i:04d}","负责人":"x","生效版本":"v","附注":""} for i in range(1,310)]
qc.append({"id":310,"status":"已确认","pending":False,"abnormal":False,"质控编号":"QC-1","标称值":"0","实测值":"112","登记编号":"QC-1","负责人":"x","生效版本":"v","附注":""})
init="if(!localStorage.getItem(%s)){localStorage.setItem(%s,%s);}"%(json.dumps(KEY),json.dumps(KEY),json.dumps(json.dumps({"qc":qc},ensure_ascii=False)))
with sync_playwright() as p:
    b=p.chromium.launch(executable_path="/usr/bin/chromium",args=["--no-sandbox"])
    pg=b.new_page(viewport={"width":390,"height":844})
    errs=[]; pg.on("pageerror",lambda e: errs.append(str(e)))
    pg.add_init_script(init)
    for url in ["http://127.0.0.1:4173/qc/QC-1","http://127.0.0.1:4173/review/qc/QC-1","http://127.0.0.1:4173/"]:
        pg.goto(url,wait_until="networkidle")
        pg.wait_for_timeout(400)
        term=pg.locator("[data-testid='qc-record-term']").count()
        title=pg.locator("h2").first.inner_text() if pg.locator("h2").count() else ""
        y=pg.evaluate("()=>{const e=document.querySelector(\"[data-testid='qc-record-term']\");return e?e.getBoundingClientRect().top:null}")
        print(url, "| term:",term,"| h2:",title,"| termY:",y)
    print("pageerrors:",errs)
    b.close()
