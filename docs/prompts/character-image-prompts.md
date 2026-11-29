# Character image prompts (for image-to-3D)

Prompts are written for image-to-3D pipelines (Tripo, Hunyuan3D, Meshy, Rodin,
TRELLIS). They follow three hard rules that make or break the result:

1. **One figure only.** Multi-view sheets and turnarounds fuse into garbage.
2. **A-pose, straight-on, orthographic.** Any twist or 3/4 angle bakes a crooked rig.
3. **Flat background, even light, no props.** Shadows and scenery become geometry.

Aspect: square (1024x1024) or 2:3 portrait (1024x1536).
Subject fills about 85% of the frame height with margin on all sides.

---

## 0. The rule that decides everything

Image-to-3D returns **one fused mesh**. Whatever the character is wearing in the
image is welded to the body forever — you cannot peel a t-shirt off it afterwards.

So pick one of two pipelines, and stay consistent:

| Goal | Pipeline |
|---|---|
| **Change clothes per slot** (shirt / pants / shoes independently) | Body in briefs only + each garment generated separately, then skinned to the same skeleton |
| **Change the whole look in one go** | Full character per outfit, each one a separate model; swapping = swapping the model |

If you generate the body *wearing a t-shirt and shorts*, you have already lost
the first option. That is the mistake to avoid.

---

## 1. Base body (the one that gets rigged)

No shirt, no trousers, no shoes. Only fitted briefs, which keeps moderation
filters happy while baking zero cloth into the body mesh.

> Full body character of a single humanoid game character standing straight in a
> relaxed A-pose, arms angled about 40 degrees away from the torso, palms facing
> the thighs, feet shoulder-width apart. Straight-on front view, orthographic
> framing, no perspective distortion, perfectly symmetrical. Semi-realistic
> stylized realism, believable anatomy of about 7.5 heads tall, athletic adult
> male in his late twenties, Southeast Asian features, warm medium-brown skin,
> short black hair, neutral relaxed expression, clean-shaven. **Bare torso, bare
> arms, bare legs, barefoot, wearing only plain fitted neutral-grey briefs. No
> shirt, no trousers, no shoes, no hat, no accessories.** Soft even frontal studio
> lighting from large diffuse sources, low contrast, no rim light, no colored
> light, no shadows on the background. Plain flat mid-grey seamless background.
> Empty hands, no props, no weapons, no text, no logo, no watermark. Entire figure
> from the top of the head to the soles of the feet visible inside the frame with
> generous margin, centered, sharp focus, 8k.

**Negative prompt**

> t-shirt, shirt, jacket, hoodie, coat, trousers, pants, jeans, shorts, shoes,
> sneakers, boots, hat, cap, gloves, armor, backpack, clothing folds, fabric
> texture, nudity, turnaround sheet, multiple views, side view, back view,
> three-quarter view, perspective distortion, dynamic pose, action pose, running,
> walking, arms down flat against body, T-pose with straight horizontal arms,
> cropped head, cropped feet, extra limbs, extra fingers, deformed hands,
> asymetrical, dramatic lighting, hard shadows, colored rim light, background
> scenery, street, room, props, weapon, glasses, text, watermark, logo, blurry,
> low resolution, extra characters, stylized cartoon, chibi, oversized head

**Why briefs and the A-pose:** the A-pose keeps armpits and crotch open so the
auto-rigger can find shoulders and hips, and gives each limb a clean silhouette
to weight. Briefs mark the hip line without adding a single vertex of cloth, so
nothing has to be cut away before garments go on.

---

## 2. Garments (the slot-swappable set)

Generate each garment on its own, hollow, with no body inside. Then fit it to the
rigged base body and transfer the weights.

Shared frame for every garment — only the description sentence changes:

> A single standalone garment: **{GARMENT}**. Displayed on an invisible
> mannequin so the garment holds a natural worn shape, hollow inside, no body, no
> head, no arms, no legs, no hands. Front view, orthographic, symmetrical, flat
> mid-grey background, soft even lighting, no shadows, no text, no logo,
> watermark. Sharp focus, 8k.

| Slot | `{GARMENT}` |
|---|---|
| Shirt | `a loose crimson-red crew-neck t-shirt with short sleeves ending mid-bicep, relaxed fit` |
| Shirt | `an oversized slate-blue pullover hoodie with the hood down, front kangaroo pocket and ribbed cuffs` |
| Shirt | `a light grey ribbed sleeveless tank top` |
| Shirt | `a pale sand-coloured short-sleeve button shirt with an open front and a chest pocket` |
| Pants | `a pair of dark indigo straight-leg jeans with a black leather belt` |
| Pants | `a pair of faded olive cargo trousers with side thigh pockets` |
| Pants | `a pair of faded violet gym shorts ending above the knee` |
| Shoes | `a pair of clean white low-top sneakers` |
| Shoes | `a pair of worn brown leather work boots` |
| Hair | `a short black hairpiece shaped as a full head of hair with a natural hairline` |
| Hat | `a navy blue baseball cap with the brim level` |
| Vest | `an open black tactical vest with two chest pouches` |

**Note on hair and hats:** hair is the one slot where image-to-3D is a poor fit,
because a separate hair mesh must exactly match the head shape. Cheaper and more
reliable: let the base body include hair, and treat hats as the only head slot.

---

## 3. Full-character variants (only for the "swap the whole model" pipeline)

Use this only if you accept that outfits are not separable. Reuse the base prompt
and swap the single clothing sentence; everything else must stay byte-identical.

**Delete these sentences from the base prompt before using this table:** the
`Bare torso...` sentence and the clothing words in the negative prompt.

| Outfit | Clothing sentence |
|---|---|
| Street tee | `Wearing a loose crimson-red crew-neck t-shirt with short sleeves ending mid-bicep, dark indigo straight-leg jeans with a black leather belt, and clean white low-top sneakers.` |
| Hoodie | `Wearing an oversized slate-blue pullover hoodie with the hood down and a front kangaroo pocket, faded olive cargo trousers with side thigh pockets, and worn brown leather work boots.` |
| Tank + vest | `Wearing a light grey ribbed sleeveless tank top under an open black tactical vest with two chest pouches, faded violet gym shorts ending above the knee, and black canvas high-tops.` |
| Button shirt | `Wearing a pale sand-coloured short-sleeve button shirt worn open over a plain white undershirt, charcoal chino trousers, and tan suede desert boots.` |

---

## 4. Midjourney / Flux / SDXL parameters

Append to the base prompt:

```
--ar 2:3 --style raw --s 150 --no turnaround, multiple views, text, watermark
```

For Flux or SDXL ComfyUI graphs, keep CFG low (3–5) and guidance near 3.5;
high CFG exaggerates the pose and breaks the A-pose.

---

## 5. After the mesh exists

Image-to-3D gives you geometry only. It does not give you a game-ready skeleton
or vertex weights, so this part is not optional:

1. Auto-rig the base body (Tripo/Meshy rig, Mixamo, or Blender Rigify + auto weights).
2. Verify the deform tests: T-pose, arms raised, deep crouch, neck twist.
3. Fit each garment to that same skeleton and transfer weights from the body.
4. Bake Idle / Walk / Run / Jump clips on the skeleton.
5. Export a single GLB containing skeleton + skinned body + skinned garments,
   each garment named `OUT_<Slot>_<Variant>`.

---

## 6. Checklist before feeding the image to the 3D generator

- [ ] Exactly one character in the frame
- [ ] Head and both feet fully inside, with margin
- [ ] Arms clearly separated from the torso (gap at armpit and hip)
- [ ] Fingers not merged into a mitten
- [ ] Straight-on, symmetric, no foreshortening
- [ ] Plain background, no cast shadow, no props
- [ ] **Base body wears no shirt, no trousers, no shoes**
- [ ] Square or 2:3, at least 1024 px on the short side
