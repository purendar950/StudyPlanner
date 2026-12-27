import type { Q } from "./MathsPyqsClient";
import type { DiscountType } from "./discount-bank";

// Work with quantities, not the nouns, people's names or language of the story.
// Preserve the distinction between a percentage, an amount and a ratio.
function normalize(raw: string) {
  return raw.replaceAll("ﬁ", "fi").toLowerCase()
    .replace(/[०-९]/g, c => String(c.charCodeAt(0) - 0x966))
    .replace(/\\[()[\]]/g, "").replace(/\\%/g, "%")
    .replace(/(\d),(?=(?:\d\d,)*\d{3}\b)/g, "$1")
    .replace(/(\d*)\s*\\(?:d|t)?frac\s*\{(\d+)\}\s*\{(\d+)\}/g,
      (_, whole, n, d) => " " + (Number(whole) + Number(n) / Number(d)) + " ")
    .replace(/\b(?:rs\.?|inr|rupees?)\s*|रुपये|रुपए/g, "₹")
    .replace(/\bper\s*cent(?:age)?\b|प्रतिशत/g, "%")
    .replace(/\b(?:purchas(?:e|ing)|buying) price\b|\bc\.?\s*p\b\.?|(?<!वि)क्रय मूल्य|लागत मूल्य/g, "cost price")
    .replace(/\bsale price\b|\bs\.?\s*p\b\.?|विक्रय मूल्य|बिक्री मूल्य/g, "selling price")
    .replace(/\b(?:list|printed|labelled) price\b|\bm\.?\s*p\b\.?|अंकित मूल्य/g, "marked price")
    .replace(/₹\s*/g, "₹")
    .replace(/मुनाफा|लाभ|फ़ायदा/g, "gain").replace(/हानि|नुकसान|घाटा/g, "loss")
    .replace(/बट्टा|छूट/g, "discount").replace(/क्रमिक|लगातार/g, "successive")
    .replace(/खरीद\p{M}*/gu, "bought").replace(/बेच\p{M}*/gu, "sold")
    .replace(/(?:\\times|[·×])/g, "*").replace(/(?:\\div|÷)/g, "/").replace(/[−–]/g, "-")
    .replace(/\s+/g, " ").trim();
}

function quantities(text: string) {
  return Array.from(text.matchAll(/(\d+(?:\.\d+)?)\s*(%?)/g), m => ({
    value: Number(m[1]), rate: !!m[2], index: m.index!,
  }));
}

// Require a unique applicable relationship that reproduces the keyed answer.
// Ambiguity is a reason to keep a question apart, never to take the first match.
function calculation(topic: string, text: string, answer: string) {
  const result = quantities(answer);
  if (result.length === 2 && /[:∶]/.test(answer) && result[1].value && topic === "Profit and Loss") {
    const values = quantities(text);
    const ratio = result[0].value / result[1].value;
    const loss = /loss|lose/.test(text);
    const label = loss ? "Loss" : "Gain";
    if (values.length === 1 && values[0].rate && /ratio/.test(text) && /cost price/.test(text) && /selling price/.test(text)) {
      const factor = 1 + (loss ? -1 : 1)*values[0].value/100;
      if (Math.abs(ratio - factor) < 1e-6) return label + " rate → Sale to cost ratio";
      if (Math.abs(ratio * factor - 1) < 1e-6) return label + " rate → Cost to sale ratio";
    }
    return;
  }
  if (result.length !== 1 || /[√^/]|\\(?:sqrt|over)|-\s*\d/.test(answer)) return;
  const given = quantities(text);
  if (given.length < 1 || given.length > 6 || given.some(n => !n.value)) return;
  const numbers = given.filter(n => !n.rate).map(n => n.value);
  const rates = given.filter(n => n.rate).map(n => n.value);
  const [a, b, c, d] = numbers;
  const [r, s] = rates;
  const shape = (n: number, p = 0) => numbers.length === n && rates.length === p;
  const candidates = new Set<string>();
  const tolerance = /one decimal|1 decimal/.test(text) ? 0.05001 : /nearest (?:whole|integer|rupee)/.test(text) ? 0.50001 : 0.00501;
  function check(name: string, value: number) {
    if (Number.isFinite(value) && Math.abs(value - result[0].value) < tolerance) candidates.add(name);
  }

  if (topic === "Profit and Loss" || topic === "Discount") {
    const priceChanged = /cost (?:price )?(?:is |was |has )?(?:increas|reduc|decreas|rises|falls|becomes)|cost price .* from /.test(text);
    const gain = /profit|gain|\bearn/.test(text);
    const loss = /loss|lose|lost|losing/.test(text);
    const change = gain ? "gain" : "loss";
    const sign = gain ? 1 : -1;
    const factor = 1 + sign * r / 100;
    const weight = /weigh|dishonest|profess|instead of (?:\d+|a)\s*(?:kg|g|kilo)/.test(text);
    const expenses = /repair|transport|refurbish|spen[dt]|expense|registration|carriage|overhead|additional cost/.test(text);
    const trade = /cost price|selling price|bought|purchas|sold|sell|buys? |खरीद|बेच/.test(text);
    const special = /free\b|tax|commission|damag|rotten|broken|spoil|per dozen|twice|double|triple|half|mixture|\/\d|\\over/.test(text);
    const offer = /discount|marked price|rebate/.test(text);
    if (priceChanged) {
      if (shape(2,1) && gain !== loss) {
        const [before, after] = /\bfrom \d|\bfrom ₹/.test(text) && /\bto .+ from /.test(text) ? [b,a] : [a,b];
        const net = 100 * (before * factor / after - 1);
        check("Fixed selling price → New " + (net < 0 ? "loss" : "gain") + " rate after cost change", Math.abs(net));
      }
      if (shape(0,2) && gain !== loss) {
        const down = /reduc|decreas|falls/.test(text);
        const cost = 1 + (down ? -1 : 1)*s/100;
        const prefix = down ? "Lower cost" : "Higher cost";
        check(prefix + " → New " + change + " rate on cost", 100 * sign * (factor/cost-1));
        check(prefix + " → New " + change + " as share of sales", 100 * sign * (1-cost/factor));
      }
      return candidates.size === 1 ? [...candidates][0] : undefined;
    }
    if (special) return;
    if (offer && !expenses && !weight) {
      const multi = /successive|consecutive|discounts|additional discount|further discount|second discount|discount series/.test(text)
        || (rates.length > 1 && !gain && !loss && !/increas|cost|mark.?up|compar|difference|above|rais|higher/.test(text));
      const keep = rates.reduce((v, rate) => v * (1 - rate / 100), 1);
      if (!gain && !loss && !/cost price|mark.?up|increas|rais/.test(text)) {
        if (shape(2) && !multi) {
          const high = Math.max(a,b), low = Math.min(a,b);
          check("Marked and selling prices → Discount rate", 100 * (high - low) / high);
          check("Marked and selling prices → Amount saved", high - low);
        }
        if (shape(2, 1) && multi) {
          check("Two prices and one discount → Missing rate", 100 * (1 - Math.min(a,b) / Math.max(a,b) / keep));
        }
        if (rates.length === 1 && !multi || (rates.length === 2 || rates.length === 3) && multi) {
          const label = multi ? rates.length + " successive discounts" : "Single discount";
          if (numbers.length === 0 && multi) check(label + " → Equivalent rate", 100 * (1 - keep));
          if (numbers.length === 1) {
            check(label + " → Selling price", a * keep);
            check(label + " → Amount saved", a * (1 - keep));
            check(label + " · Reverse from sale price", a / keep);
            check(label + " · Reverse from savings", a / (1 - keep));
          }
        }
      }
      if (shape(1,2) && !multi && gain !== loss) {
        for (const [profit, off] of [[r,s],[s,r]]) {
          const kept = 1 - off/100;
          const sold = 1 + sign * profit/100;
          check("Marked price → Discount → Cost at a " + change, a * kept / sold);
          check("Cost → " + change + " → Marked price before discount", a * sold / kept);
          if (/above|higher|mark.?up|rais|increas/.test(text)) {
            check("Cost → Markup → Discount → Selling price", a * (1 + profit/100) * kept);
            check("Cost → Markup → Discount → " + change + " amount", sign * a * ((1 + profit/100) * kept - 1));
            check("Net " + change + " amount → Cost before markup", sign * a / ((1 + profit/100) * kept - 1));
          }
        }
      }
      if (shape(0,3) && (gain || loss) && /above|higher|mark.?up/.test(text) && multi) {
        const net = (100 + r) * (1-s/100) * (1-rates[2]/100) - 100;
        check("Markup then two discounts → Net " + (net < 0 ? "loss" : "gain") + " rate", Math.abs(net));
      }
      if (shape(0, 2) && (gain || loss) && !multi) {
        // The discount may precede or follow the markup in the wording.
        for (const [up, off] of [[r,s],[s,r]]) {
          const net = (100 + up) * (1 - off / 100) - 100;
          check("Markup then discount → Net " + (net < 0 ? "loss" : "gain") + " rate", Math.abs(net));
          check("Discount and " + change + " → Markup rate", (100 + sign * up) / (1 - off / 100) - 100);
          check("Markup and " + change + " → Discount rate", 100 * (up - sign * off) / (100 + up));
        }
      }
    } else if (weight) {
      if (shape(1,1) && gain && /kg|kilogram/.test(text)) {
        check("Gain at cost → Actual grams delivered", a * 1000 / factor);
      }
      if (shape(2) && /weight|dishonest|instead|place of|profess/.test(text)) {
        const grams = given.map(n => n.value * (/^\d+(?:\.\d+)?\s*(kg|kilogram)/.test(text.slice(n.index)) ? 1000 : 1));
        check("Short weight at cost → Gain rate", 100 * (Math.max(...grams) / Math.min(...grams) - 1));
      }
    } else if (expenses && gain !== loss) {
      if (shape(3)) {
        const delta = sign * (c - a - b);
        check("Include expenses → " + change + " rate", delta * 100 / (a + b));
        check("Include expenses → " + change + " amount", delta);
      }
      if (shape(2,1)) {
        check("Include expenses → Selling price at a " + change, (a + b) * factor);
        check("Expenses as a percentage → Net " + change + " rate", sign * (b / (a*(1+r/100))-1)*100);
      }
    } else if (trade && (gain || loss)) {
      if (shape(0,2) && /two hands|first dealer|first trader/.test(text)) {
        check("Overall and first gain → Second gain rate", 100*((100+r)/(100+s)-1));
        check("Overall and first gain → Second gain rate", 100*((100+s)/(100+r)-1));
      }
      if (shape(2,1) && gain !== loss && /per |each|rate of/.test(text)) {
        check("Unit cost and " + change + " rate → Sale for multiple items", a*b*factor);
      }
      if (shape(3) && /each|per item/.test(text)) {
        const net = 100*(c/b-1);
        check("Compare individual prices → " + (net < 0 ? "loss" : "gain") + " rate", Math.abs(net));
      }
      const equalTotals = /equal|same as|equivalent/.test(text) && /cost price/.test(text) && /selling price/.test(text);
      const quantity = /how many|for a rupee|for a dollar|per piece|per item|per unit|कितने/.test(text);
      if (shape(1,1) && gain !== loss && (equalTotals || quantity)) {
        check("Equal totals at a " + change + " → Quantity sold", a / factor);
        check("Equal totals at a " + change + " → Quantity bought", a * factor);
      } else if (shape(1,1) && gain !== loss && !/each|difference|ratio|more than|less than|\b(?:two|three|four|five|six|seven|eight|nine|ten)\b|per (?:dozen|piece)/.test(text)) {
        check("Cost and " + change + " rate → Selling price", a * factor);
        check("Sale price and " + change + " rate → Cost", a / factor);
        check("Cost and " + change + " rate → " + change + " amount", a * r / 100);
        check("Sale price and " + change + " rate → " + change + " amount", a * r / 100 / factor);
        check("Amount and " + change + " rate → Cost", a * 100 / r);
        check("Amount and " + change + " rate → Selling price", a * 100 / r * factor);
      }
      if (shape(0,1) && gain !== loss && /selling price|on the selling/.test(text)) {
        check("Convert " + change + " on sale to rate on cost", 100 * r / (100 - sign * r));
        check("Convert " + change + " on cost to rate on sale", r / factor);
      }
      if (shape(0,1) && /cost price/.test(text) && /selling price/.test(text)) {
        if (/cost price.*\d\s*%.*selling price/.test(text)) {
          check("Cost as a share of sale → " + change + " rate", sign * (100 / r - 1) * 100);
        }
        if (/selling price.*\d\s*%.*cost price/.test(text)) {
          check("Sale as a share of cost → " + change + " rate", sign * (r - 100));
        }
      }
      if (shape(2) && !/\bper |ratio|more than|less than/.test(text)) {
        const high = Math.max(a,b), low = Math.min(a,b);
        if (/for a rupee|for one rupee|for a dollar/.test(text)) {
          if (gain) check("Quantity per rupee → Gain rate", 100*(a/b-1));
          if (loss) check("Quantity per rupee → Loss rate", 100*(1-a/b));
        } else if (equalTotals) {
          const ratio = text.indexOf("cost price") < text.indexOf("selling price") ? a/b : b/a;
          if (gain) check("Equal totals → Gain rate per item", 100 * (ratio - 1));
          if (loss) check("Equal totals → Loss rate per item", 100 * (1 - ratio));
        } else if (/selling price of \d|cost price of \d/.test(text)) {
          if (gain !== loss) {
            check("Gain or loss equals cost of some items → " + change + " rate", b * 100 / a);
            check("Gain or loss equals sales of some items → " + change + " rate", b * 100 / (a - sign * b));
          }
        } else if (gain !== loss || /gain or loss|profit or loss|profit\/loss|loss or profit|loss or gain/.test(text)) {
          const netGain = gain && loss ? b > a : gain;
          const outcome = netGain ? "gain" : "loss";
          if (!answer.includes("₹")) check("Cost and sale price → " + outcome + " rate", (high - low) * 100 / (netGain ? low : high));
          if (/sold|sell|selling price/.test(text) && /bought|purchas|buys?|cost price/.test(text)) {
            if (!result[0].rate) check("Cost and sale price → " + outcome + " amount", high - low);
          }
          if (/\b(?:profit|loss|gain) (?:of |is )?₹/.test(text)) {
            check("Sale price and " + change + " amount → Cost", high - sign * low);
            check("Cost and " + change + " amount → Selling price", high + sign * low);
          }
        }
        if (gain && loss && /equal|same/.test(text)) check("Equal gain and loss → Cost", (a + b) / 2);
      }
      if (shape(4) && /rate of|\d+ for |each|bought|purchas|buys|cost price/.test(text)) {
        const net = (d / c) / (b / a) - 1;
        check("Compare unit prices → " + (net < 0 ? "Loss" : "Gain") + " rate", Math.abs(net) * 100);
      }
      if (shape(2,1) && /sold|sell/.test(text) && !/equal|same as|ratio/.test(text)) {
        for (const start of [1,-1]) {
          if (start > 0 ? !gain : !loss) continue;
          const delta = b * (1+start*r/100) / a - 1;
          check("Recover cost at a " + (start > 0 ? "gain" : "loss") + " → New " + (delta > 0 ? "gain" : "loss") + " rate", 100*Math.abs(delta));
          if (/profit|loss|gain/.test(text) && /₹/.test(text)) {
            check("Sale and " + (start > 0 ? "gain" : "loss") + " amount → Cost → New sale at a " + change, (a - start*b) * factor);
          }
        }
      }
      const pair = /each|two (?:articles|items)|on one|another|same price|same cost|same selling|same amount|other at|both|is the same|दो वस्तु/.test(text);
      if (pair && (shape(1,2) || shape(0,2))) {
        for (const [left,right] of [[1,1],[-1,1],[1,-1],[-1,-1]]) {
          if ((left < 0 || right < 0) !== loss || (left > 0 || right > 0) !== gain) continue;
          const totalCost = 100/(100+left*r) + 100/(100+right*s);
          const outcome = totalCost > 2 ? "loss" : "gain";
          const same = r === s && left !== right;
          const label = same ? "Equal sale prices and opposite equal rates" : "Equal sale prices → Combine costs";
          check(label + " → " + outcome + " rate", Math.abs(2 / totalCost - 1) * 100);
          if (a) check(label + " → " + outcome + " amount", a * Math.abs(2-totalCost));
          const net = (left*r + right*s)/2;
          check("Equal costs → Overall " + (net < 0 ? "loss" : "gain") + " rate", Math.abs(net));
        }
      }
      if (numbers.length === 1 && (rates.length === 2 || rates.length === 3)) {
        // Try the signs permitted by the text. A changed sale price and a
        // chain of resales have different intermediate values, even with two rates.
        for (let mask = 0; mask < 2 ** rates.length; mask++) {
          const signed = rates.map((v,i) => mask & (1 << i) ? -v : v);
          if (signed.some(v => v < 0) !== loss || signed.some(v => v > 0) !== gain) continue;
          const steps = signed.map(v => v > 0 ? "gain" : "loss").join(" → ");
          const scale = signed.reduce((v,n) => v * (1 + n / 100), 1);
          if (/sold .* to |sells? .* to |resold|further|again|successive|dealer|wholesaler|trader|फिर/.test(text)) {
            check("Resale · " + steps + " → Final price", a * scale);
            check("Resale · " + steps + " → Original cost", a / scale);
          }
          if (rates.length === 2) {
            if (/more|less|difference|exceed|higher|lower|instead|increased|decreased/.test(text)) {
              check("Difference between sales · " + (gain && loss ? "gain and loss" : change + " rates") + " → Cost", a * 100 / Math.abs(signed[0] - signed[1]));
            }
            check("Reprice from " + (signed[0] > 0 ? "gain" : "loss") + " to " + (signed[1] > 0 ? "gain" : "loss"), a * (100 + signed[1]) / (100 + signed[0]));
          }
        }
      }
      if (shape(2) && gain && loss && /equal|same/.test(text)) {
        check("Equal rates → Gain or loss percentage", 100 * Math.abs(a - b) / (a + b));
      }
      if (shape(2,1) && gain && loss && /equal|same/.test(text)) {
        check("Equal rates → Cost → New price at a gain", (a + b) / 2 * (1 + r / 100));
        check("Equal rates → Cost → New price at a loss", (a + b) / 2 * (1 - r / 100));
      }
    }
  }
  if (topic === "Simple Interest (SI)" && !/compound|month|days?|instalment|installment|half|ratio|twice|double|difference/.test(text)) {
    if (shape(2,1)) {
      const principal = Math.max(a,b), years = Math.min(a,b);
      const fraction = years * r / 100;
      check("Principal, years and rate → Simple interest", principal * fraction);
      check("Principal, years and rate → Total amount", principal * (1 + fraction));
      check("Interest, years and rate → Principal", principal / fraction);
      check("Amount, years and rate → Principal", principal / (1 + fraction));
      check("Principal, interest and rate → Years", 100 * years / principal / r);
    }
    if (shape(3) && /rate|%/.test(text)) {
      const [years,interest,principal] = [...numbers].sort((x,y)=>x-y);
      check("Principal, interest and years → Rate", 100 * interest / principal / years);
      check("Principal, amount and years → Rate", 100 * (principal - interest) / interest / years);
    }
  }
  if (topic === "Compound Interest (CI)" && shape(2,1) && !/month|quarter|half|instalment|installment|simple|difference/.test(text)) {
    const principal = Math.max(a,b), years = Math.min(a,b);
    const scale = (1 + r / 100) ** years;
    check("Annual compounding → Amount", principal * scale);
    check("Annual compounding → Interest", principal * (scale - 1));
    check("Reverse annual compounding → Principal", principal / scale);
  }
  if (topic === "Average" && !rates.length) {
    if (shape(3) && /replace|place of|join|new|leave/.test(text)) {
      const sign = /fall|reduc|decreas|less/.test(text) ? -1 : 1;
      const mode = sign < 0 ? "lower" : "higher";
      for (const [size, mean, shift] of [[a,b,c],[a,c,b],[b,a,c],[b,c,a]]) {
        if (/replace|place of/.test(text)) {
          check("Replacement → Find incoming value for " + mode + " mean", mean+size*sign*shift);
          check("Replacement → Find outgoing value for " + mode + " mean", mean-size*sign*shift);
        } else {
          check("One joins → Find incoming value from " + mode + " mean", mean+(size+1)*sign*shift);
          check("One leaves → Find outgoing value from " + mode + " mean", mean-(size-1)*sign*shift);
        }
      }
    }
    if (numbers.length >= 3 && /following|numbers (?:are|is)|observations (?:are|is)/.test(text)) {
      check("Sum observations → Divide by count", numbers.reduce((x,y)=>x+y) / numbers.length);
    }
    if (shape(4) && /average|mean/.test(text) && !/leave|join|replac/.test(text)) {
      check("Two group sizes and means → Combined average", (a*b+c*d)/(a+c));
      check("Two group sizes and means → Combined average", (a*b+c*d)/(b+d));
    }
    if (shape(3) && /average|mean/.test(text)) {
      if (/innings|match|student|person|number/.test(text) && !/wrong|mistake|instead|replac|place of/.test(text)) {
        for (const [size,mean] of [[a,b],[b,a]]) {
          check("Add one observation → New mean", (size*mean+c)/(size+1));
          check("Remove one observation → New mean", (size*mean-c)/(size-1));
          check("Target mean → Required next value", (size+1)*c - size*mean);
        }
      }
    }
  }
  if (topic === "Percentage" && shape(1,1) && !/twice|half|ratio|population|years?|exam|marks|votes/.test(text)) {
    if (/increas|rais|more|higher|decreas|reduc|less|lower/.test(text)) {
      const down = /decreas|reduc|less|lower/.test(text);
      const scale = 1 + (down ? -r : r)/100;
      check(down ? "Decrease a quantity" : "Increase a quantity", a * scale);
      check(down ? "Undo a decrease" : "Undo an increase", a / scale);
    } else {
      check("Percentage of a quantity", a * r / 100);
      check("Part and percentage → Whole", a * 100 / r);
    }
  }
  if ((topic === "Time and Work" || topic === "Pipe and Cistern") && (shape(2) || shape(3))
      && !/leave|after|before|join|alternate|daily|efficiency|twice|half|remaining|minutes?|hours?.*days?|days?.*hours?|\d\s*\/\s*\d/.test(text)) {
    if (/together|jointly|both|simultaneously|मिलकर|एक साथ/.test(text)) {
      const drain = /empty|empties|drain|outlet|leak/.test(text);
      const actors = shape(2) ? "Two" : "Three";
      if (!drain) {
        check(actors + " individual rates → Combined time", 1 / numbers.reduce((v,n) => v + 1/n, 0));
        const fastest = Math.min(...numbers);
        check(actors + " workers and combined time → Missing individual time", 1 / (2/fastest - numbers.reduce((v,n) => v + 1/n, 0)));
      } else {
        check(actors + " pipes · Subtract outlet → Fill time", 1 / (1/a + (c ? 1/b - 1/c : -1/b)));
      }
    }
  }
  if (topic === "Time Speed and Distance" && shape(2) && !/train|stoppage|late|early/.test(text)) {
    if (/average/.test(text)) {
      check("Equal distances → Average speed", 2*a*b/(a+b));
      check("Equal times → Average speed", (a+b)/2);
    } else if (/km|metre|meter|hour|घंट/.test(text)) {
      if (/km\s*\/\s*h|kmph|km per hour/.test(text) && /minutes?/.test(text)) {
        check("Convert minutes → Distance", a*b/60);
        check("Distance and speed → Minutes", 60*a/b);
        check("Distance and speed → Minutes", 60*b/a);
      } else if (!/minutes?|seconds?/.test(text)) {
        check("Speed and time → Distance", a*b);
        const target = /what (?:is |was )?(?:the |his )?speed|find .*speed|how fast|speed .*?\?$/.test(text) ? "Speed" : "Time";
        check("Uniform motion → " + target, a/b);
        check("Uniform motion → " + target, b/a);
      }
    }
  }
  if (topic === "Boat and Stream" && shape(2)) {
    const diff = Math.abs(a-b);
    check("Downstream and upstream speeds → Stream", diff/2);
    check("Downstream and upstream speeds → Still water", (a+b)/2);
    check("Still water and current → Downstream", a+b);
    check("Still water and current → Upstream", diff);
  }
  if (topic === "Mensuration (2D)" && shape(2) && !/cost|path|increas|decreas|ratio|fenc/.test(text)) {
    if (/rectang/.test(text)) {
      check("Rectangle sides → Area", a*b);
      check("Rectangle sides → Perimeter", 2*(a+b));
      check("Rectangle sides → Diagonal", Math.hypot(a,b));
      if (/area/.test(text)) check("Rectangle area and one side → Other side", Math.max(a,b)/Math.min(a,b));
    }
    if (/triangle/.test(text) && /height|altitude|perpendicular/.test(text)) check("Base and height → Triangle area", a*b/2);
  }
  if (topic === "Ratio and Proportion" && shape(3)) {
    if (/fourth proportion/.test(text)) check("Fourth proportional", b*c/a);
    if (/ratio|∶|:/.test(text) && /sum|total|divid|distribut|difference/.test(text)) {
      const difference = /difference/.test(text);
      const source = difference ? "Difference" : "Total";
      for (const [x,y,total] of [[a,b,c],[b,c,a]]) {
        const part = total / (difference ? Math.abs(x-y) : x+y);
        check(source + " and ratio → Larger share", part*Math.max(x,y));
        check(source + " and ratio → Smaller share", part*Math.min(x,y));
      }
    }
  }
  if (candidates.size === 1) return [...candidates][0];
}

// Keep the order of operations and the links between each intermediate value
// and its next use. Discard the prose around the equations. Only accept a trace
// when the working uses all the inputs and leads to the keyed result.
function working(text: string, answer: string, solution: string) {
  const inputs = quantities(text);
  const result = quantities(answer);
  if (!solution || inputs.length < 2 || result.length !== 1 || /[√^/\\]|-\s*\d/.test(answer)) return;
  const roles = new Map<number,string>();
  for (const input of inputs) {
    if (!roles.has(input.value)) roles.set(input.value, (input.rate ? "p" : "n") + roles.size);
  }
  if (roles.size < 2 || roles.has(result[0].value)) return;
  const used = new Set<string>();
  const steps: string[] = [];
  const work = normalize(solution.split(/alternate method|additional information/i)[0]);
  const expressions = /(?:^|[=⇒:→\s])([(\d][\d.()\s%+*/-]{2,120})=\s*₹?\s*(\d+(?:\.\d+)?)/g;
  for (const match of work.matchAll(expressions)) {
    const output = Number(match[2]);
    if (roles.has(output) || !/[+*/-]/.test(match[1])) continue;
    const step = match[1].replace(/\s+/g, "").replace(/\d+(?:\.\d+)?/g, raw => {
      const role = roles.get(Number(raw));
      if (role) used.add(role);
      return role ?? raw;
    });
    if (!/[np]\d/.test(step)) continue;
    roles.set(output, "n" + roles.size);
    steps.push(step);
    if (Math.abs(output - result[0].value) < 0.00001) {
      if (used.size === roles.size - 1) return steps.join(";");
      return;
    }
  }
}

// Conservative fallback for question templates. Numeric constants in powers,
// identities, divisibility rules, diagrams and answer-dependent prompts matter.
function template(topic: string, text: string) {
  if (/Algebra|Trigonometry|Number |Simplification|LCM|Geometry|Interpretation|Series|Miscellaneous/.test(topic)
    || /[\\^√²³=]|diagram|figure|graph|chart|table below|following|which of|shown|shaded|ratio|∶/.test(text)) return;
  const slots = new Map<string,number>();
  const key = text.replace(/\d+(?:\.\d+)?/g, n => {
    if (!slots.has(n)) slots.set(n, slots.size);
    return "#" + slots.get(n);
  });
  if (slots.size >= 2) return key;
}

export function groupBySolution(topic: string, types: DiscountType[]): DiscountType[] {
  const groups = new Map<string, DiscountType>();
  const identical = new Map<string, DiscountType>();
  for (const type of types) for (const q of type.items) {
    const raw = q.q.trim().replace(/\s+/g, " ");
    const dependsOnOptions = /which of|following (?:option|statement)|chart|figure|graph|diagram|table (?:shows|below|given)|given below|shown|shaded/i.test(raw)
      || topic === "Data Interpretation (DI)" || !raw;
    const exact = dependsOnOptions ? JSON.stringify([raw,q.o,q.s]) : JSON.stringify([raw, q.o[q.a]]);
    let group = identical.get(exact);
    if (!group) {
      const text = normalize(raw).replace(/\s+(?:a\)|\(a\))\s+.*$/, "")
        .replace(/\b1 (decimal|places? of decimal)/g, "one $1").replace(/\b2 (decimal|places? of decimal)/g, "two $1") // rounding instructions are not inputs
        .replace(/\b2 (articles|items) /g, "two $1 ");
      const answer = normalize(q.o[q.a] ?? "");
      const label = !dependsOnOptions && calculation(topic, text, answer);
      const steps = !label && !dependsOnOptions && working(text, answer, q.s ?? "");
      const wording = !label && !steps && !dependsOnOptions && template(topic, text);
      const key = label ? "formula:" + label
        : steps ? "working:" + type.title + ":" + steps
        : wording ? "template:" + wording
        : "single:" + q.id;
      group = groups.get(key);
      if (!group) {
        group = { title: label || type.title, items: [] };
        groups.set(key, group);
      }
      identical.set(exact, group);
    }
    group.items.push(q);
  }
  return [...groups.values()].sort((x,y) => y.items.length - x.items.length);
}
