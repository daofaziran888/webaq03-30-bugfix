#!/usr/bin/env python3
# -*- coding: utf-8 -*-
import json
from playwright.sync_api import sync_playwright
BASE="http://127.0.0.1:4173"; CHROMIUM="/usr/bin/chromium"; KEY="lab-analysis-desk:entries"
def seed_script(e):
    p=json.dumps(json.dumps(e,ensure_ascii=False))
    return "if(!localStorage.getItem(%s)){localStorage.setItem(%s,%s);}"%(json.dumps(KEY),json.dumps(KEY),p)
def benign(n,start=1):
    return [{"id":i,"status":"已确认","pending":False,"abnormal":False,"质控编号":f"QC-{i:04d}",
             "标称值":"100","实测值":"100","登记编号":f"QC-{i:04d}","负责人":"质控员","生效版本":"v1","附注":""}
            for i in range(start,start+n)]
def qr(rid,c,n,m):
    return {"id":rid,"status":"已确认","pending":False,"abnormal":False,"质控编号":c,"标称值":str(n),
            "实测值":str(m),"登记编号":c,"负责人":"质控员","生效版本":"v1","附注":""}
qc=benign(307)+[qr(308,"QC-1",0,112),qr(309,"QC-1",100,112),qr(310,"QC-1",98,112)]
with sync_playwright() as p:
    b=p.chromium.launch(executable_path=CHROMIUM,args=["--no-sandbox"])
    ctx=b.new_context(viewport={"width":390,"height":844})
    pg=ctx.new_page()
    pg.on("pageerror", lambda e: print("PAGEERROR:", e))
    pg.add_init_script(seed_script({"qc":qc}))
    pg.goto(BASE+"/qc",wait_until="networkidle")
    pg.wait_for_selector("[data-testid='qc-desk-queue']")
    pg.locator("[data-testid='qc-case-open-QC-1']").first.click()
    pg.wait_for_selector("[data-testid='qc-case-dialog']")
    pg.locator("[data-testid='qc-review-create']").click()
    pg.wait_for_selector("[data-testid='qc-matter-id']")
    print("create msg:", pg.locator("[data-testid='qc-op-text']").all_inner_texts())
    pg.locator("[data-testid='qc-basis-check-309']").click()
    pg.wait_for_timeout(300)
    print("after check100 readout:", pg.locator("[data-testid='qc-checked-readout']").count(),
          pg.locator("[data-testid='qc-checked-nominal']").all_inner_texts())
    pg.locator("[data-testid='qc-review-return']").click()
    pg.wait_for_timeout(500)
    print("after return intake:", pg.locator("[data-testid='qc-intake']").inner_text())
    print("op msgs:", pg.locator("[data-testid='qc-op-text']").all_inner_texts())
    print("empty hint:", pg.locator("[data-testid='qc-checked-empty']").count())
    btn=pg.locator("[data-testid='qc-basis-check-310']")
    print("check98 button count/enabled/visible:", btn.count(), btn.is_enabled(), btn.is_visible())
    box=btn.bounding_box(); print("btn box:", box)
    btn.click()
    for i in range(10):
        pg.wait_for_timeout(200)
        nom=pg.locator("[data-testid='qc-checked-nominal']").all_inner_texts()
        dev=pg.locator("[data-testid='qc-checked-deviation']").all_inner_texts()
        msg=pg.locator("[data-testid='qc-op-text']").all_inner_texts()
        print(f"t+{(i+1)*200}ms nominal={nom} dev={dev} msg={msg}")
        if nom and nom[0].strip()=="98":
            break
    pg.screenshot(path="/workspace/verify/debug_c6.png")
    b.close()
