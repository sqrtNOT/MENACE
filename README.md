# MENACE: the matchbox machine that learns

An interactive 3D replica of Donald Michie's 1961 **M**atchbox **E**ducable **N**oughts **A**nd **C**rosses **E**ngine or MENACE for short.
By making clever use of symmetries you can represent every state of a tic-tac-toe board with only 304 matchboxes, one per position, which are filled with beads that represent the moves MENACE can make from that position.
We learn the game through a form of reinforcement learning where if the AI won moves that led to a win are rewarded and if it lost then moves that led to a loss are punished. That means that MENACE improves as you play against it.

**▶ [Play it in your browser](https://sqrtnot.github.io/MENACE/)** · [20-second demo video](demo/menace-demo.mp4)

## Run it

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # static site in dist/
npm test         # engine checks: 304 boxes, symmetry, learning
npm run bake     # redraw the wood and bead textures in src/textures/ (needs Chromium)
```

## What's inside

| File | Function |
| --- | --- |
| `src/engine.js` | Game logic. This handles the initial setup, the symmetries, updating the reinforcement learning, the AI opponents, and headless self-play for fast training.|
| `src/scene.js` | The 3D visual environment and animations. This handles drawing the MENACE cabinet, opening boxes, camera movements, etc.|
| `src/physics.js` | Small position-based simulator for marble physics inside of the trays and bowls.|
| `src/patterns.js` | The nine bead designs: colour plus a raised pattern (also used as bump and roughness maps) |
| `src/texturegen.js` | Draws the wood, matchbox paper and bead textures, and the small bead pictures used in the UI. `npm run bake` runs it once and saves the images to `src/textures/`, so the game doesn't compute them at startup. |
| `src/main.js` | Game flow and animations (pull box → shake → draw → play → reinforce → return), UI panels, inspector, training chart |

## Notes on faithfulness
- MENACE always plays X and moves first. Boxes start with 4/3/2/1 beads per available move depending on how many moves have happened so far ignoring symmetries. So the first move gets 4 marbles each of side-corner-center. The second move gets 3 marbles each, etc.
- Michie's rule was to resign when a box is empty. However against a perfect opponent that can empty box #1 which makes MENACE resign every game so we refill box 1 by default. Every other box that runs out stays empty, and MENACE resigns when it reaches one. The original rule can be toggled in the settings.
- A box holds at most 56 beads, exactly what its tray shows. When a full box wins, it makes room by removing beads of its other moves at random, in proportion to how many each has (they go to the confiscated bowl). One side effect is that two equally good moves don't balance out: if a box has 2 instant win moves, one of them will eventually crowd the other out completely. That doesn't hurt play since either move wins. We tried taking beads from the most dominant move instead, which does balance them out (51-5 drifts to 28-28), but it makes MENACE much weaker: against a random player it lost about 10% of games instead of about 3%.
