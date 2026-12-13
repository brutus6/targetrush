/* Target Rush solver.
 * Finds an exact (or the closest possible) way to reach the target using
 * + − × ÷ on whole positive numbers, each number used at most once.
 * Iterative deepening means the first exact answer found uses the fewest steps.
 * Works as a plain script (window.TRSolver), a Web Worker, or a Node module. */
(function () {
  'use strict';
  var OPS = ['+', '−', '×', '÷'];

  function solve(input, target) {
    var nums = input.slice();
    var sa = [], so = [], sb = [], sr = [];
    var bestDiff = Infinity, bestVal = null, bestSteps = [], found = false;

    for (var k = 0; k < nums.length; k++) {
      var d0 = Math.abs(nums[k] - target);
      if (d0 < bestDiff) { bestDiff = d0; bestVal = nums[k]; }
    }
    if (bestDiff === 0) return done();

    function record(depth, r) {
      var d = Math.abs(r - target);
      if (d < bestDiff) {
        bestDiff = d; bestVal = r; bestSteps = [];
        for (var s = 0; s <= depth; s++) bestSteps.push({ a: sa[s], op: so[s], b: sb[s], r: sr[s] });
        if (d === 0) found = true;
      }
    }

    function dfs(n, depth, maxDepth) {
      for (var i = 0; i < n - 1; i++) {
        for (var j = i + 1; j < n; j++) {
          var x = nums[i], y = nums[j];
          var a = x >= y ? x : y, b = x >= y ? y : x;
          for (var o = 0; o < 4; o++) {
            var r;
            if (o === 0) r = a + b;
            else if (o === 1) { if (a === b) continue; r = a - b; if (r === b) continue; }
            else if (o === 2) { if (b === 1) continue; r = a * b; }
            else { if (b === 1 || a % b) continue; r = a / b; if (r === b) continue; }
            sa[depth] = a; so[depth] = OPS[o]; sb[depth] = b; sr[depth] = r;
            record(depth, r);
            if (found) return true;
            if (depth + 1 < maxDepth && n > 2) {
              var xl = nums[n - 1];
              nums[i] = r; nums[j] = nums[n - 1];
              var hit = dfs(n - 1, depth + 1, maxDepth);
              nums[n - 1] = xl; nums[j] = y; nums[i] = x;
              if (hit) return true;
            }
          }
        }
      }
      return false;
    }

    for (var maxDepth = 1; maxDepth < nums.length; maxDepth++) {
      if (dfs(nums.length, 0, maxDepth)) break;
    }
    return done();

    function done() { return { diff: bestDiff, value: bestVal, steps: bestSteps }; }
  }

  var api = { solve: solve };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined') window.TRSolver = api;
  else if (typeof self !== 'undefined' && typeof importScripts === 'function') {
    self.onmessage = function (e) {
      self.postMessage({ id: e.data.id, result: solve(e.data.nums, e.data.target) });
    };
  }
})();
