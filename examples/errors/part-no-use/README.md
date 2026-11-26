# Part no use

Error: src/query.sql: HSQL7014: /*if :p*/ does not use its parameter: write the parameter in the part, or use a flag, /*on :f*/ … /*end*/

The block opens with `/*if :p*/`, but `:p` never appears inside the block.

Fix: Reference `:p` inside the block, or switch to a boolean flag (`/*on :f*/ ... /*end*/`) if no value is needed.
