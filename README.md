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
```

## What's inside

| File | Function |
| --- | --- |
| `src/engine.js` | Game logic. This handles the initial setup, the symmetries, updating the reinforcement learning, the AI opponents, and headless self-play for fast training.|
| `src/scene.js` | The 3D visual environment and animations. This handles drawing the MENACE cabinet, opening boxes, camera movements, etc.|
| `src/physics.js` | Small position-based simulator for marble physics inside of the trays and bowls.|
| `src/patterns.js` | The nine bead designs: colour plus a raised pattern (also used as bump and roughness maps) |
| `src/main.js` | Game flow and animations (pull box → shake → draw → play → reinforce → return), UI panels, inspector, training chart |

## Notes on faithfulness
- MENACE always plays X and moves first. Boxes start with 4/3/2/1 beads per available move depending on how many moves have happened so far ignoring symmetries. So the first move gets 4 marbles each of side-corner-center. The second move gets 3 marbles each, etc.
- Michie's rule was to resign when a box is empty. However against a perfect opponent that can empty box #1 which makes MENACE resign every game so we refills box 1 by default. The original rule can be toggled in the settings.
- A box holds at most 56 beads which makes updates beyond a certain point unstable. When a full box wins, beads are taken from the most dominant move in that box to make room. So if a box has 2 instant win moves with 51-5 marbles each they will eventually balance out to 28-28.
