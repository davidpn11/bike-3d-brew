---
name: model-review
description: Review a finished bike GLB with the bike-check reports and renders. Use to compare two web models or to identify which rebuild or texture stage could explain a defect.
---

# Review a finished bike model

1. Run `bun run bikecheck -- <model.glb> --out <dir>`. Use the published web GLB and keep the reports outside the repo. The CLI uses GLB data only. For v4, add `--hints tools/bikecheck/hints/bombtrack-hook-v4.json` to measure 11 named frame sections. Use new model-root hints for another fit or recording when automatic tube candidates are incomplete. See [The bike check](../../../docs/PIPELINE.md#the-bike-check).
2. Read `report.md`, all 3 sheets and the 2 views in each finding's close-up. Use `report.json` for the 5° wheel slices, tube stations, threshold direction and model-root boxes. If the wheel fit failed or a render is missing, report the missing evidence. Use the same options and thresholds for comparable runs.
3. Answer these questions in order for each version:

   1. Can you count the rear cogs individually? Give the visible count or say it is indeterminate. Check the chainring and its gap from the crank.
   2. Are both rubber outlines continuous, especially at 270°? Give the angular span, average deviation and fraction of the profile missing for each flagged arc.
   3. Are both rotors separate from the fork or stays? Look for thin sheets extending beyond the brake and check whether the hub, axle and brake still have distinct shapes.
   4. Follow each of the top, down, seat and head tubes, both seat stays, both chain stays, both fork legs and the seatpost. Check the joins by eye. Compare local centre and width changes to the 10 mm station measurements. Mark an occluded section as unmeasured. A smooth bend, taper or oval section can be intentional.
   5. Is the colour consistent along each tyre tread? Zoom into stains and distinguish a decal or worn patch from colour copied from a nearby tube. In the head-tube and cockpit views, read the logo and follow the cables. Look for stretched letters and unusually flat cables.
4. Give each finding's sheet or close-up, place, number and threshold when available. Use the stage table in [The model pipeline](../../../docs/PIPELINE.md#what-you-see-and-which-stage-causes-it) and label any causal claim inferred unless you have stage evidence. In the previous model's report, match by part, angle or position. Report what appeared, improved, persisted or lacked measurements, using the previous and current values.
5. Report the limits of the evidence. The GLB cannot prove the true colour or shape of the bike. Parts smaller than the mesh can remain indistinct. State which defects came from visual review, which the CLI flagged and which parts the available views leave unresolved.
