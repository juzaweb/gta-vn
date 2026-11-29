# Outfit image prompts (for image-to-3D)

Companion to `character-image-prompts.md`. The base body already exists
(`public/models/character.glb`, 1.70 m, Mixamo rig, relaxed A-pose), so every
garment here must be generated as a **hollow shell** that fits over it.

## The one rule

Image-to-3D returns a single fused mesh. If the outfit image contains a person,
the body is welded into the garment and the result is unusable as clothing.

So: **no body, no skin, no head, no hands, no feet** — only fabric holding a
body-shaped hollow volume. State this twice, in the positive and negative prompt.

The garment must also be generated in the same relaxed A-pose as the body, or the
sleeves and trouser legs will not line up when you fit it.

---

## 1. Full outfit (one set, single mesh)

Use this when the outfit is worn as one piece and does not need per-slot mixing.

> A single complete outfit displayed on an invisible mannequin: an olive-green
> military field jacket with a stand collar, two chest pockets and buttoned
> cuffs, worn open over a plain charcoal crew-neck t-shirt, with dark navy
> loose-fit cargo trousers that include side thigh pockets and a black webbing
> belt, and black leather lace-up combat boots. The outfit holds the natural
> worn shape of a body in a relaxed A-pose, with the sleeves angled outward
> roughly 20 degrees from the torso and the trouser legs slightly separated. The
> garment is completely hollow inside — no body, no torso, no head, no neck, no
> hands, no arms, no legs, no feet, no skin visible anywhere, empty cuffs and
> empty boot openings. Straight-on front view, orthographic framing, no
> perspective distortion, perfectly symmetrical. Semi-realistic game asset
> quality, clean fabric folds, visible stitching and seams, worn leather texture
> on the boots. Soft even frontal studio lighting from large diffuse sources, low
> contrast, no rim light, no colored light, no shadows on the background. Plain
> flat mid-grey seamless background. No hanger, no stand, no props, no text, no
> logo, no watermark. Entire outfit from collar to boot soles visible inside the
> frame with generous margin, centered, sharp focus, 8k.

**Negative prompt**

> person, human, body, torso, chest, stomach, skin, face, head, neck, hands,
> fingers, arms, legs, feet, bare skin, mannequin visible, dress form, hanger,
> clothes stand, multiple outfits, two outfits, layering of many garments,
> floating pieces, disconnected sleeves, melting fabric, fused limbs, deformed
> boot, extra pockets, text, watermark, logo, label, price tag, dramatic
> lighting, hard shadows, colored rim light, background scenery, street, room,
> mirror, reflection, blurry, low resolution, cropped collar, cropped boot soles,
> three-quarter view, side view, back view, turnaround sheet

**Why plain flat background and even light:** any cast shadow or floor the
generator invents becomes solid geometry in the mesh, and you then have to carve
it out by hand in Blender.

---

## 2. Per-slot variants (for mix-and-match)

Generate one slot at a time, using the shared frame below. Only the description
sentence changes, so every piece lands in the same pose and scale.

> A single standalone garment: **{GARMENT}**. Displayed on an invisible mannequin
> so it holds a natural worn shape, completely hollow inside — no body, no torso,
> no head, no hands, no legs, no skin visible anywhere. Straight-on front view,
> orthographic, symmetrical, plain flat mid-grey background, soft even studio
> lighting, no shadows, no hanger, no props, no text, no logo, watermark. Clean
> seams and stitching, semi-realistic game asset quality, sharp focus, 8k.

| Slot | `{GARMENT}` |
|---|---|
| Shirt | `an olive-green military field jacket with a stand collar, two chest pockets and buttoned cuffs, worn open` |
| Shirt | `an oversized slate-blue pullover hoodie with the hood down, a front kangaroo pocket and ribbed cuffs, sleeves angled outward` |
| Shirt | `a light grey ribbed sleeveless tank top` |
| Shirt | `a pale sand short-sleeve button shirt with an open front and one chest pocket` |
| Pants | `dark navy loose-fit cargo trousers with side thigh pockets and a black webbing belt, legs slightly separated` |
| Pants | `dark indigo straight-leg jeans with a black leather belt, legs slightly separated` |
| Pants | `faded violet gym shorts ending above the knee` |
| Shoes | `black leather lace-up combat boots, both boots facing forward, empty openings` |
| Shoes | `clean white low-top sneakers, both shoes facing forward, empty openings` |
| Hat | `a navy blue baseball cap with the brim level` |
| Vest | `an open black tactical vest with two chest pouches` |

Trousers and boots are the two slots that most often fail, because the generator
tends to close the legs together. Always add `legs slightly separated` and, for
boots, `both boots facing forward`.

---

## 3. Meshy settings

| Setting | Value | Why |
|---|---|---|
| Input | Image | Text mode invents its own pose |
| Symmetry | On | A-pose garments must be symmetrical to fit |
| Polycount | 3k–8k | Garments do not need body-level detail |
| Texture | 1K | Fabric reads fine at gameplay distance |
| Rigging | **Off** | A garment is not an independent character |

Do not ask Meshy to rig the garment. The garment is skinned in Blender onto the
existing body skeleton instead.

---

## 4. Fitting the garment to the body (after Meshy)

This part is not optional — a raw image-to-3D garment never sits on the body
correctly.

1. Import the garment GLB next to the body in Blender.
2. Scale it so the shoulders and hip line match the body, then align it in the
   A-pose. Expect to move it by a few centimetres.
3. Shrinkwrap the garment onto the body with a small offset (8–12 mm) so it
   presses against the skin instead of floating.
4. Add a Solidify modifier (3–5 mm) so the fabric has thickness and no
   see-through faces.
5. Delete any geometry the generator invented below the hem or outside the
   silhouette, such as caps closing the collar or trouser cuffs.
6. Parent to the same armature as the body and transfer vertex weights from the
   body with `Data Transfer` (nearest face interpolated), then smooth weights at
   the shoulders, elbows and knees.
7. Rename the object `OUT_<Slot>_<Variant>` and export.
8. Test the deform poses: arms raised, deep crouch, neck twist. Fix weight
   bleeding at the armpits and crotch before shipping.

---

## 5. Checklist before feeding the image to Meshy

- [ ] No person, body, skin, hands, feet or face anywhere in the image
- [ ] Garment is hollow, cuffs and openings are empty
- [ ] Straight-on, symmetric, sleeves angled out, legs slightly apart
- [ ] Cuffs and hem clearly visible, not clipped by the frame
- [ ] Plain background, no cast shadow, no hanger, no stand
- [ ] Colours flat and readable, no heavy atmospheric lighting
- [ ] Square or 2:3, at least 1024 px on the short side
