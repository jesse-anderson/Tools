# Constraint Lab reference data

Reference answers for `tools/constraint-lab.html`, computed outside the engine
on the maintainer's host. Never regenerate them from engine output.

- `anchors.json`: N-queens counts, at-most-one encoding sizes, chromatic numbers
  (Petersen, Grotzsch, Mycielski 5, a crown graph with greedy and DSATUR
  counts), a textbook max flow and min cut, a bipartite matching and its vertex
  cover, the Wyndor LP with optimum and duals, a knapsack whose LP relaxation
  rounds to the wrong answer, and the Wikipedia sudoku with its unique solution.
  Built by `reference/make_anchors.py` in the private engine repository with
  brute force, networkx, SciPy (HiGHS) and MiniSat 2.2 via PySAT.
- `uf20-01.cnf` (satisfiable) and `uuf50-01.cnf` (unsatisfiable): two SATLIB
  uniform random 3-SAT instances, byte for byte, from
  https://www.cs.ubc.ca/~hoos/SATLIB/Benchmarks/SAT/RND3SAT/. Each ends with a
  line `%` then a line `0`, which a DIMACS reader must stop at.

Further checks run by the maintainer, not committed: all 3,000 instances of
uf20-91, uf50-218 and uuf50-218 agree with their labels; the Inkala 2012 sudoku
has a unique solution (MiniSat); 17 exported OR-Tools scripts run on ortools
9.15 and match the engine.
