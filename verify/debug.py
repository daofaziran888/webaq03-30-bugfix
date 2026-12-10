#!/usr/bin/env python3
# -*- coding: utf-8 -*-
import json
from playwright.sync_api import sync_playwright

BASE="http://127.0.0.1:4173"; CHROMIUM="/usr/bin/chromium"; KEY="lab-analysis-desk:entries"
def seed_script(e): return "window.localStorage.setItem(%s,%s);" % (json.dumps(KEY), json.dumps(json.dumps(e,ensure_ascii=False)))
def benign(n,start=1):
    return [{"id":i,"status":"已确认","pending":False,"abnormal":False,"质控编号":f"QC-{i:04d}",
             "标称值":"100","实测值":"100","登记编号":f"QC-{i:04d}","负责人":"质控员","生效版本":"v1","附注":"常规"}
            for i in range(start,start+n)]
def qr(rid,code,nom,meas):
    return {"id":rid,"status":"已确认","pending":False,"abnormal":False,"质控编号":code,"标称值":str(nom),
            "实测值":str(meas),"登记编号":code,"负责人":"质控员","生效版本":"v1","附注":""}

with sync_playwright() as p:
    b=p.chromium.launch(executable_path=CHROMIUM,args=["--no-sandbox"])
    # ---- Debug 1: A reload-reopen ----
    qc=benign(309)+[qr(310,"QC-1",0,112)]
    ctx=b.new_context(viewport={"width":390,"height":844})
    pg=ctx.new_page()
    errs=[]
    pg.on("console", lambda m: errs.append(f"CONSOLE {m.type}: {m.text}") if m.type in ("error","warning") else None)
    pg.on("pageerror", lambda e: errs.append(f"PAGEERROR: {e}"))
    pg.add_init_script(seed_script({"qc":qc}))
    pg.goto(BASE+"/qc",wait_until="networkidle")
    pg.locator("[data-testid='cross-action-btn']",has_text="检查质控样偏离").first.click()
    pg.wait_for_timeout(200)
    pg.locator("[data-testid='cross-qc-handle-310']").click()
    pg.wait_for_selector("[data-testid='qc-case-dialog']")
    pg.locator("[data-testid='qc-supplement-nominal']").fill("100")
    pg.locator("[data-testid='qc-supplement-submit']").click()
    pg.wait_for_selector("[data-testid='qc-basis-311']")
    pg.locator("[data-testid='qc-basis-check-311']").click()
    pg.wait_for_selector("[data-testid='qc-checked-readout']")
    pg.locator("[data-testid='qc-review-confirm']").click()
    pg.wait_for_selector("[data-testid='qc-confirmed']")
    print("phase1 confirmed OK; review rows:",
          json.loads(pg.evaluate("localStorage.getItem(%s)"%json.dumps(KEY)))["review"] and
          [(r["id"],r.get("关联质控编号"),r["status"]) for r in json.loads(pg.evaluate("localStorage.getItem(%s)"%json.dumps(KEY)))["review"]])
    pg.reload(wait_until="networkidle")
    pg.wait_for_selector("table.data-table tbody tr")
    pg.wait_for_timeout(500)
    print("after reload URL:", pg.url)
    print("queue open buttons:", pg.locator("[data-testid='qc-case-open-QC-1']").count())
    print("queue card text:", pg.locator("[data-testid='qc-case-card-QC-1']").inner_text()[:200])
    pg.locator("[data-testid='qc-case-open-QC-1']").first.click()
    pg.wait_for_timeout(800)
    print("modal count:", pg.locator("[data-testid='qc-case-dialog']").count())
    print("workspace count:", pg.locator("[data-testid='qc-case-workspace']").count())
    print("matter-id count:", pg.locator("[data-testid='qc-matter-id']").count())
    print("confirmed count:", pg.locator("[data-testid='qc-confirmed']").count())
    print("op message:", pg.locator("[data-testid='qc-op-text']").all_inner_texts())
    print("body has qc-confirmed text?", "复核已办结" in pg.content())
    pg.screenshot(path="/workspace/verify/debug_reload_modal.png", full_page=False)
    print("errors:", errs[-10:])
    ctx.close()

    # ---- Debug 2: /review table buttons ----
    qc2=benign(308)+[qr(309,"QC-1",100,112), qr(310,"QC-2",0,112)]
    ctx=b.new_context(viewport={"width":390,"height":844})
    pg=ctx.new_page()
    errs2=[]
    pg.on("pageerror", lambda e: errs2.append(f"PAGEERROR: {e}"))
    pg.add_init_script(seed_script({"qc":qc2}))
    pg.goto(BASE+"/qc",wait_until="networkidle")
    pg.wait_for_selector("table.data-table tbody tr")
    pg.locator("[data-testid='cross-action-btn']",has_text="检查质控样偏离").first.click()
    pg.wait_for_timeout(200)
    pg.locator("[data-testid='cross-qc-handle-310']").click()
    pg.wait_for_selector("[data-testid='qc-case-dialog']")
    pg.locator("[data-testid='qc-case-close']").click()
    pg.wait_for_timeout(300)
    pg.locator("[data-testid='cross-qc-handle-309']").click()
    pg.wait_for_selector("[data-testid='qc-case-dialog']")
    pg.locator("[data-testid='qc-basis-check-309']").click()
    pg.wait_for_selector("[data-testid='qc-checked-readout']")
    pg.locator("[data-testid='qc-review-confirm']").click()
    pg.wait_for_selector("[data-testid='qc-confirmed']")
    entries=json.loads(pg.evaluate("localStorage.getItem(%s)"%json.dumps(KEY)))
    print("\nD-state review rows:", [(r["id"],r.get("关联质控编号"),r.get("复核事项类型"),r["status"]) for r in entries["review"]])
    pg.goto(BASE+"/review",wait_until="networkidle")
    pg.wait_for_selector("[data-testid='qc-review-queue']")
    pg.wait_for_timeout(800)
    print("review table rows:", pg.locator("table.data-table tbody tr").count())
    print("review-qc-handle count:", pg.locator("[data-testid='review-qc-handle']").count())
    print("generic action buttons sample:", pg.locator(".row-actions [data-testid^='action-']").count())
    tids=pg.evaluate("""() => Array.from(document.querySelectorAll('.data-table tbody tr')).map(tr => ({
        testid: tr.getAttribute('data-testid'),
        actions: Array.from(tr.querySelectorAll('.row-actions button')).map(b=>b.getAttribute('data-testid'))
    }))""")
    for t in tids:
        if any("QC" in (a or "") or "review-qc" in (a or "") for a in t["actions"]) or t["testid"] in ("row-4","row-5"):
            print(t)
    pg.screenshot(path="/workspace/verify/debug_review_page.png", full_page=True)
    print("errors2:", errs2[-10:])
    ctx.close()
    b.close()
