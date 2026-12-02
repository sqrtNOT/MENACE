# MENACE: the matchbox machine that learns

An interactive 3D replica of Donald Michie's 1961 **M**atchbox **E**ducable **N**oughts **A**nd **C**rosses **E**ngine.
304 matchboxes, one per position, are filled with beads and learn tic-tac-toe by reinforcement.

**▶ [Play it in your browser](https://sqrtnot.github.io/MENACE/)** · [20-second demo video](demo/menace-demo.mp4)

## Run it

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # static site in dist/
npm test         # engine checks: 304 boxes, symmetry, learning
```

## What's inside

| File | Role |
| --- | --- |
| `src/engine.js` | Pure game logic: box generation with symmetry reduction (1 + 12 + 108 + 183 = 304), bead drawing, Michie's +3/+1/−1 update, random/sloppy/perfect opponents, fast self-play |
| `src/scene.js` | three.js world: wooden cabinet of instanced matchboxes with a label atlas, sliding-tray matchbox models, board, bowls, PBR-lit marbles, camera choreography |
| `src/physics.js` | Small position-based marble simulator per tray/bowl. Tray motion becomes a fictitious force, so shaking really jostles the marbles, and they roll with correct rotation |
| `src/patterns.js` | The nine bead designs: colour **plus** a unique raised pattern (also used as bump and roughness maps) so beads never rely on colour |
| `src/main.js` | Game flow and animations (pull box → shake → draw → play → reinforce → return), UI panels, inspector, training chart |

## Accessibility
- Every bead has a colour from the Okabe–Ito palette *and* one of nine textures (bands, dots, checks, zigzag, rings, segments, hatch, stars, waves). The texture is physically raised and catches the light.
- Settings → *Colour-vision simulation* previews protanopia, deuteranopia, tritanopia and achromatopsia.
- Hover any marble for its name and meaning. The training chart uses textures plus a table view.

## Notes on faithfulness
- MENACE plays X and moves first. Boxes start with 4/3/2/1 beads per move for its moves 1/3/5/7, and symmetric positions only hold one bead pattern per set of equivalent moves.
- Michie's rule was to resign when a box is empty. Against a perfect opponent that can empty box #1 for good, so this replica refills empty boxes by default. The original rule is a setting.
- A box holds at most 56 beads, exactly what its tray shows. When a full box wins, beads of its other moves are drawn out at random (and go to the confiscated bowl) to make room, so learning carries on. Older saves with bigger boxes are scaled down to 56 in the same proportions.
