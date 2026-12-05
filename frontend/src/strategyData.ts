export interface VenueOption {
  id: string;
  name: string;
  neighborhood: string;
  cost: number;
  capacity: number;
  closes_at_min: number;
  closes_label: string;
  has_projector: boolean;
  halal_friendly: boolean;
  booking_status: "proposed" | "confirmed";
  notes: string;
  uncertainty: string;
}

export interface TimelineSlot {
  id: string;
  title: string;
  start_min: number;
  duration_min: number;
  owner: string;
  kind: "logistics" | "food" | "keynote" | "demos" | "wrap";
  note: string;
}

export interface TacticalCard {
  id: string;
  title: string;
  cost: number;
  effect_kind: "add_capacity" | "earlier_speaker" | "extend_close" | "swap_keynote_demos" | "add_budget" | "custom";
  effect_value: number;
  description: string;
  uncertainty: string;
  generated_by_ai?: boolean;
}

export interface PlanSnapshot {
  event_title: string;
  budget: number;
  attendees: number;
  speaker_name: string;
  speaker_arrival_min: number;
  selected_venue_id: string;
  venues: VenueOption[];
  timeline: TimelineSlot[];
  plan_status: "proposed" | "confirmed" | "published";
  outgoing_subject: string;
  outgoing_message: string;
  active_disruptions: string[];
  extra_costs?: number;
  applied_cards?: string[];
}

export interface MoveEvaluation {
  grade: "Excellent" | "Good" | "Inaccuracy" | "Mistake" | "Blunder";
  symbol: "!!" | "!" | "?!" | "?" | "??";
  actor: "user" | "ai";
  move_summary: string;
  explanation: string;
  consequence: string;
  better_alternative?: string | null;
  tradeoff: string;
  uncertainty: string;
  changed_fields: string[];
}

export interface HistoryEntry {
  index: number;
  label: string;
  snapshot: PlanSnapshot;
  evaluation: MoveEvaluation;
}

export function fmtTime(minutes: number): string {
  const h24 = Math.floor(minutes / 60) % 24;
  const m = minutes % 60;
  const suffix = h24 < 12 ? "AM" : "PM";
  const h12 = h24 % 12 || 12;
  return `${h12}:${String(m).padStart(2, "0")} ${suffix}`;
}

export function rebuildMessage(plan: PlanSnapshot): { subject: string; body: string } {
  const venue = plan.venues.find((v) => v.id === plan.selected_venue_id) || plan.venues[0];
  const sorted = [...plan.timeline].sort((a, b) => a.start_min - b.start_min);
  const keynote = sorted.find((s) => s.kind === "keynote");
  const start = sorted[0]?.start_min ?? 1020;

  return {
    subject: `Updated Venue & Schedule: ${plan.event_title} (${venue.name})`,
    body: `Hi everyone — due to the Block B pipe repair, ${plan.event_title} has moved to ${venue.name} (${venue.neighborhood}, capacity ${venue.capacity}). Doors open at ${fmtTime(start)} with Halal buffet & networking, and ${plan.speaker_name}'s keynote is scheduled for ${keynote ? fmtTime(keynote.start_min) : "7:45 PM"}. Please let us know if you have any dietary updates!`,
  };
}

export interface LocalAudit {
  venue: VenueOption;
  lastEnd: number;
  budgetIssue: string | null;
  capacityIssue: string | null;
  speakerIssue: string | null;
  closingIssue: string | null;
  totalIssues: number;
}

export function auditPlanLocal(plan: PlanSnapshot): LocalAudit {
  const venue = plan.venues.find((v) => v.id === plan.selected_venue_id) || plan.venues[0];
  const keynote = plan.timeline.find((s) => s.kind === "keynote");
  const lastEnd = Math.max(...plan.timeline.map((s) => s.start_min + s.duration_min), 1200);

  const totalCost = venue.cost + (plan.extra_costs || 0);
  const budgetIssue =
    totalCost > plan.budget
      ? `Over budget by S$${(totalCost - plan.budget).toLocaleString()} (S$${totalCost.toLocaleString()} vs S$${plan.budget.toLocaleString()})`
      : null;

  const capacityIssue =
    venue.capacity < plan.attendees
      ? `Seats ${venue.capacity}, but ${plan.attendees} attending (${plan.attendees - venue.capacity} short)`
      : null;

  const speakerIssue =
    keynote && keynote.start_min < plan.speaker_arrival_min
      ? `${plan.speaker_name} arrives at ${fmtTime(plan.speaker_arrival_min)} — ${plan.speaker_arrival_min - keynote.start_min} min after keynote starts`
      : null;

  const closingIssue =
    lastEnd > venue.closes_at_min
      ? `Ends ${fmtTime(lastEnd)}, ${lastEnd - venue.closes_at_min} min past ${venue.closes_label} close`
      : null;

  const totalIssues = [budgetIssue, capacityIssue, speakerIssue, closingIssue].filter(Boolean).length;
  return { venue, lastEnd, budgetIssue, capacityIssue, speakerIssue, closingIssue, totalIssues };
}

export const RAW_SOURCES = [
  {
    title: "Email: Campus Facilities Office",
    body: "Booking #8841 (Seminar Hall B) cancelled due to burst pipe. S$400 deposit refunded. Student Council approved up to S$2,000 for an external central Singapore space (projector + Wi-Fi required).",
  },
  {
    title: "Telegram: #event-committee",
    body: "Eventbrite shows 42 confirmed, PLUS 18 NUS/NTU club signups = 60 total attendees (14 Halal, 6 vegetarian). Dr. Priya's flight SQ321 is delayed—she lands at 6:45 PM and reaches central SG around 7:45 PM.",
  },
  {
    title: "Doc: Original Saturday Run-of-Show",
    body: "5:00 PM Doors • 5:30 PM Halal Buffet • 6:00 PM Keynote (Dr. Priya) • 7:00 PM Lightning Demos (5 teams) • 8:30 PM Q&A (hard stop 9:30 PM).",
  },
];

export const INITIAL_SNAPSHOT: PlanSnapshot = {
  event_title: "SG Student AI Builders Night",
  budget: 2000,
  attendees: 60,
  speaker_name: "Dr. Priya Nair",
  speaker_arrival_min: 19 * 60 + 45, // 7:45 PM
  selected_venue_id: "v_trehaus",
  venues: [
    {
      id: "v_trehaus",
      name: "TREhaus Event Lounge",
      neighborhood: "City Hall / Funan",
      cost: 1350,
      capacity: 40,
      closes_at_min: 22 * 60,
      closes_label: "10:00 PM",
      has_projector: true,
      halal_friendly: true,
      booking_status: "proposed",
      notes: "Lowest price & central, but capped at 40 seated.",
      uncertainty: "Saturday evening hold expires in 3 hours.",
    },
    {
      id: "v_hive",
      name: "The Hive Lavender",
      neighborhood: "Lavender MRT",
      cost: 1450,
      capacity: 70,
      closes_at_min: 21 * 60 + 30,
      closes_label: "9:30 PM",
      has_projector: true,
      halal_friendly: true,
      booking_status: "proposed",
      notes: "Fits 70 under budget with projector; strict 9:30 PM teardown.",
      uncertainty: "HDMI adapter & mic check not yet confirmed with venue manager.",
    },
    {
      id: "v_justco",
      name: "JustCo Marina One",
      neighborhood: "Marina Bay MRT",
      cost: 1850,
      capacity: 85,
      closes_at_min: 22 * 60 + 30,
      closes_label: "10:30 PM",
      has_projector: true,
      halal_friendly: true,
      booking_status: "proposed",
      notes: "Generous 85-seat room & late 10:30 PM close, leaves S$150 buffer.",
      uncertainty: "Weekend security clearance list required 24h in advance.",
    },
    {
      id: "v_distrii",
      name: "Distrii Republic Plaza",
      neighborhood: "Raffles Place MRT",
      cost: 2200,
      capacity: 90,
      closes_at_min: 23 * 60,
      closes_label: "11:00 PM",
      has_projector: true,
      halal_friendly: true,
      booking_status: "proposed",
      notes: "Premium auditorium, but S$200 over current emergency cap.",
      uncertainty: "Student discount waiver unconfirmed.",
    },
  ],
  timeline: [
    {
      id: "t_doors",
      title: "Doors Open & Check-in",
      start_min: 17 * 60,
      duration_min: 30,
      owner: "Mei",
      kind: "logistics",
      note: "Verify 60 RSVPs (Eventbrite + NUS/NTU list)",
    },
    {
      id: "t_food",
      title: "Halal Buffet & Networking",
      start_min: 17 * 60 + 30,
      duration_min: 30,
      owner: "Aisha",
      kind: "food",
      note: "14 Halal + 6 Vegetarian — update caterer address by 5 PM",
    },
    {
      id: "t_keynote",
      title: "Keynote: Dr. Priya Nair",
      start_min: 18 * 60,
      duration_min: 60,
      owner: "Dan",
      kind: "keynote",
      note: "AI Systems in Production",
    },
    {
      id: "t_demos",
      title: "Student Lightning Demos (5 Teams)",
      start_min: 19 * 60,
      duration_min: 90,
      owner: "Mei",
      kind: "demos",
      note: "Requires projector + HDMI",
    },
    {
      id: "t_wrap",
      title: "Q&A & Wrap-up",
      start_min: 20 * 60 + 30,
      duration_min: 60,
      owner: "Committee",
      kind: "wrap",
      note: "Hard stop & teardown",
    },
  ],
  plan_status: "proposed",
  outgoing_subject: "Updated Venue & Schedule: SG Student AI Builders Night (TREhaus Event Lounge)",
  outgoing_message:
    "Hi everyone — due to the Block B pipe repair, SG Student AI Builders Night has moved to TREhaus Event Lounge (City Hall / Funan, capacity 40). Doors open at 5:00 PM with Halal buffet & networking, and Dr. Priya Nair's keynote is scheduled for 6:00 PM. Please let us know if you have any dietary updates!",
  active_disruptions: ["Campus Hall B cancelled (burst pipe)", "Dr. Priya's flight SQ321 delayed until 7:45 PM"],
};

export const INITIAL_EVALUATION: MoveEvaluation = {
  grade: "Blunder",
  symbol: "??",
  actor: "user",
  move_summary: "Initial crisis state (before recovery moves)",
  explanation:
    "Two critical clashes block launch: TREhaus seats 40 for 60 attendees (20 short), and Dr. Priya's 6:00 PM keynote starts 1h 45m before she arrives at 7:45 PM.",
  consequence: "Publishing now would turn away 20 registered students and leave the 6:00 PM keynote slot empty.",
  better_alternative:
    "Switch to The Hive Lavender (S$1,450, 70 seats) or JustCo Marina One (S$1,850, 85 seats), then drag the Keynote past 7:45 PM.",
  tradeoff: "The Hive Lavender saves S$400 for catering buffers, while JustCo Marina One buys an extra hour before closing.",
  uncertainty: "Venue Saturday availability and caterer address cutoff (5:00 PM today) are not yet confirmed.",
  changed_fields: [],
};


export const DEFAULT_CARDS: TacticalCard[] = [
  {
    id: "card_chairs",
    title: "Rent 20 Folding Chairs",
    cost: 220,
    effect_kind: "add_capacity",
    effect_value: 20,
    description: "Adds 20 extra seats to your current venue.",
    uncertainty: "Aisles get tighter; fire safety cap should be checked.",
  },
  {
    id: "card_express",
    title: "Airport Express Transfer",
    cost: 120,
    effect_kind: "earlier_speaker",
    effect_value: 45,
    description: "Fast-tracks speaker arrival 45 minutes earlier.",
    uncertainty: "Depends on Changi baggage & PIE traffic.",
  },
  {
    id: "card_late",
    title: "Negotiate Late Close (+1h)",
    cost: 180,
    effect_kind: "extend_close",
    effect_value: 60,
    description: "Extends your venue's closing time by 60 minutes.",
    uncertainty: "Requires building security overtime sign-off.",
  },
  {
    id: "card_swap",
    title: "Swap Keynote & Demos",
    cost: 0,
    effect_kind: "swap_keynote_demos",
    effect_value: 0,
    description: "Moves Lightning Demos earlier and Keynote after speaker arrival.",
    uncertainty: "Demo teams must set up AV 30 minutes earlier.",
  },
];

export const MISSION_2_SNAPSHOT: PlanSnapshot = {
  event_title: "Campus Hackathon Finals (100-Guest Surge)",
  budget: 2400,
  attendees: 100,
  speaker_name: "Marcus Tan (Lead Judge)",
  speaker_arrival_min: 19 * 60 + 30, // 7:30 PM
  selected_venue_id: "m2_hub",
  venues: [
    {
      id: "m2_hub",
      name: "LaunchPad Studio B",
      neighborhood: "One-North",
      cost: 1600,
      capacity: 75,
      closes_at_min: 21 * 60 + 30,
      closes_label: "9:30 PM",
      has_projector: true,
      halal_friendly: true,
      booking_status: "proposed",
      notes: "Affordable, but 25 seats short for 100 hackers.",
      uncertainty: "Extra folding chairs need building approval.",
    },
    {
      id: "m2_aud",
      name: "Lifelong Learning Hall",
      neighborhood: "Paya Lebar MRT",
      cost: 2150,
      capacity: 120,
      closes_at_min: 22 * 60 + 30,
      closes_label: "10:30 PM",
      has_projector: true,
      halal_friendly: true,
      booking_status: "proposed",
      notes: "Seats 120 comfortably with full AV & late 10:30 PM close.",
      uncertainty: "Catering loading bay closes at 6 PM.",
    },
    {
      id: "m2_hotel",
      name: "Marina Innovation Ballroom",
      neighborhood: "Promenade MRT",
      cost: 2900,
      capacity: 150,
      closes_at_min: 23 * 60,
      closes_label: "11:00 PM",
      has_projector: true,
      halal_friendly: true,
      booking_status: "proposed",
      notes: "Spacious ballroom, but S$500 over budget without a sponsor card.",
      uncertainty: "Requires full prepayment.",
    },
  ],
  timeline: [
    { id: "m2_t1", title: "Team Check-in & Booth Setup", start_min: 17 * 60, duration_min: 30, owner: "Ops", kind: "logistics", note: "100 participants + power strips" },
    { id: "m2_t2", title: "Dinner & Sponsor Mingle", start_min: 17 * 60 + 30, duration_min: 45, owner: "Catering", kind: "food", note: "Halal bento boxes" },
    { id: "m2_t3", title: "Judge Keynote: Marcus Tan", start_min: 18 * 60 + 15, duration_min: 45, owner: "MC", kind: "keynote", note: "Starts before judge arrives!" },
    { id: "m2_t4", title: "Finalist Live Demos (8 Teams)", start_min: 19 * 60, duration_min: 120, owner: "Stage", kind: "demos", note: "Requires HDMI switcher" },
    { id: "m2_t5", title: "Awards & Closing", start_min: 21 * 60, duration_min: 60, owner: "Committee", kind: "wrap", note: "Runs past 9:30 PM close!" },
  ],
  plan_status: "proposed",
  outgoing_subject: "Updated Finals Venue: Campus Hackathon Finals (LaunchPad Studio B)",
  outgoing_message: "Hackathon Finals are currently set at LaunchPad Studio B (75 seats) with 100 RSVPs and a 9:30 PM hard stop.",
  active_disruptions: ["25 surprise walk-in RSVPs (100 total)", "Lead Judge Marcus Tan arrives at 7:30 PM"],
  extra_costs: 0,
  applied_cards: [],
};

export function applyTacticalCard(plan: PlanSnapshot, card: TacticalCard): PlanSnapshot {
  const next: PlanSnapshot = {
    ...plan,
    venues: plan.venues.map((v) => ({ ...v })),
    timeline: plan.timeline.map((t) => ({ ...t })),
    extra_costs: (plan.extra_costs || 0) + (card.cost || 0),
    applied_cards: [...(plan.applied_cards || []), card.id],
    plan_status: "proposed",
  };

  if (card.effect_kind === "add_capacity") {
    next.venues = next.venues.map((v) =>
      v.id === next.selected_venue_id ? { ...v, capacity: v.capacity + (card.effect_value || 20) } : v
    );
  } else if (card.effect_kind === "earlier_speaker") {
    next.speaker_arrival_min = Math.max(17 * 60, next.speaker_arrival_min - (card.effect_value || 45));
  } else if (card.effect_kind === "extend_close") {
    next.venues = next.venues.map((v) => {
      if (v.id !== next.selected_venue_id) return v;
      const nm = Math.min(23 * 60 + 30, v.closes_at_min + (card.effect_value || 60));
      return { ...v, closes_at_min: nm, closes_label: fmtTime(nm) };
    });
  } else if (card.effect_kind === "add_budget") {
    next.budget += card.effect_value || 400;
  } else if (card.effect_kind === "swap_keynote_demos") {
    const keynote = next.timeline.find((s) => s.kind === "keynote");
    const demos = next.timeline.find((s) => s.kind === "demos");
    if (keynote && demos) {
      const oldK = keynote.start_min;
      keynote.start_min = Math.max(next.speaker_arrival_min, demos.start_min);
      demos.start_min = oldK;
      next.timeline.sort((a, b) => a.start_min - b.start_min);
    }
  }
  return next;
}

export function parseTimeToMin(raw: string): number | null {
  const s = raw.trim().toLowerCase();
  const m = s.match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/);
  if (!m) return null;
  let h = parseInt(m[1], 10);
  const mins = m[2] ? parseInt(m[2], 10) : 0;
  const ap = m[3];
  if (ap === "pm" && h < 12) h += 12;
  if (ap === "am" && h === 12) h = 0;
  if (!ap && h >= 1 && h <= 11) h += 12; // evening events default PM
  return h * 60 + mins;
}

export function computeScorecard(plan: PlanSnapshot, audit: LocalAudit): { rank: "S" | "A" | "B" | "C"; summary: string } {
  const totalCost = audit.venue.cost + (plan.extra_costs || 0);
  if (audit.totalIssues === 0) {
    const headroom = plan.budget - totalCost;
    if (headroom >= 300) {
      return { rank: "S", summary: `Flawless Run! Zero clashes & S$${headroom.toLocaleString()} under budget.` };
    }
    return { rank: "A", summary: `Clean Run! All ${plan.attendees} guests seated & synced on time.` };
  }
  if (audit.totalIssues === 1) {
    return { rank: "B", summary: `Almost there — 1 clash left to resolve.` };
  }
  return { rank: "C", summary: `${audit.totalIssues} clashes disrupted the evening. Rewind & try a new move!` };
}
