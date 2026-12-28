import {expect, it} from "vitest";
import {archiveFilter} from "../current-affairs/archive-search";

const march = {topicSlug:"science-technology",item:{summary:"ISRO satellite launch"},
  topic:{name:"Science, Space and Defence"},dates:{isoNews:"2026-03-31"}};

it("treats short names and calendar ranges as filters, not mandatory keywords in one article",()=>{
  for(const request of ["Start tech current affairs January to December 2026",
    "sci tech current affairs all January to December 2026","Science & Technology Jan–Dec 2026",
    "Sci-Tech 2026","science technology Mar 2026 ISRO"]){
    const matches=archiveFilter(request);
    expect(matches(march)).toBe(true);
    expect(matches({...march,topicSlug:"sports"})).toBe(false);
    expect(matches({...march,dates:{isoNews:"2025-03-31"}})).toBe(false);
  }
  expect(archiveFilter("sci tech April to May 2026")(march)).toBe(false);
  expect(archiveFilter("sci tech 2026 NASA")(march)).toBe(false);
});

it("supports non-consecutive month lists separately from ranges",()=>{
  const feb={...march,dates:{isoNews:"2026-02-14"}};
  for (const q of ["Sci-Tech Jan and March 2026","Sci-Tech Mar, Jan 2026"]) {
    expect(archiveFilter(q)(feb)).toBe(false);
    expect(archiveFilter(q)(march)).toBe(true);
  }
  expect(archiveFilter("Sci-Tech Jan–Mar 2026")(feb)).toBe(true);
});
