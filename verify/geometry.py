import json
from playwright.sync_api import sync_playwright
KEY="lab-analysis-desk:entries"
qc=[]
for i in range(1,310):
    qc.append({"id":i,"status":"已确认","pending":False,"abnormal":False,"质控编号":f"QC-{i:04d}","标称值":"100","实测值":"100","登记编号":f"QC-{i:04d}","负责人":"质控员","生效版本":"v1","附注":"常规质控"})
qc.append({"id":310,"status":"已确认","pending":False,"abnormal":False,"质控编号":"QC-1","标称值":"0","实测值":"112","登记编号":"QC-1","负责人":"质控员","生效版本":"v1","附注":"缺标称基准"})
init="if(!localStorage.getItem(%s)){localStorage.setItem(%s,%s);}"%(json.dumps(KEY),json.dumps(KEY),json.dumps(json.dumps({"qc":qc},ensure_ascii=False)))
with sync_playwright() as p:
    b=p.chromium.launch(executable_path="/usr/bin/chromium",args=["--no-sandbox"])
    pg=b.new_page(viewport={"width":390,"height":844})
    pg.add_init_script(init)
    pg.goto("http://127.0.0.1:4173/qc",wait_until="networkidle")
    pg.wait_for_selector("table.data-table tbody tr")
    m=pg.evaluate("""()=>{const e=document.querySelector("[data-testid='action-310-记录质控']");const r=e.getBoundingClientRect();
      const link=document.querySelector("[data-testid='qc-row-open-310']");const lr=link.getBoundingClientRect();
      return {lastBtnDoc:r.top+scrollY, lastBtnViewport:r.top, codeLinkDoc:lr.top+scrollY, queueH:document.querySelector('.qc-queue').getBoundingClientRect().height};}""")
    print("FULL LIST:",json.dumps(m,ensure_ascii=False))
    # 过滤 QC-1 后行内记录质控位置
    pg.locator("[data-testid='filter-质控编号']").fill("QC-1")
    pg.locator("[data-testid='query']").click()
    pg.wait_for_timeout(400)
    rows=pg.locator("table.data-table tbody tr").count()
    mf=pg.evaluate("""()=>{const e=document.querySelector("[data-testid='action-310-记录质控']");if(!e)return null;const r=e.getBoundingClientRect();return {y:r.top,doc:r.top+scrollY};}""")
    print("FILTERED rows:",rows,"last action:",mf)
    # 点击质控编号链接打开案件，测量记录质控锚点
    pg.locator("[data-testid='qc-row-open-310']").click()
    pg.wait_for_selector("[data-testid='qc-case-dialog']")
    mt=pg.evaluate("""()=>{const e=document.querySelector("[data-testid='qc-record-term']");const r=e.getBoundingClientRect();return {viewportY:r.top};}""")
    print("MODAL term y:",mt)
    pg.screenshot(path="/workspace/verify/geometry_modal.png")
    b.close()
