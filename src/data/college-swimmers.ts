// Reviewed on 2026-12-14. Keep transfers in competition order. A commitment
// alone isn't evidence of a college swim. See docs/college-swimmers.md.
export const colleges = {
  appstate: {
    name: "Appalachian State University",
    colors: ["#242424", "#ffcc00"],
  },
  byu: { name: "Brigham Young University", colors: ["#002e5d", "#f9fafc"] },
  brown: { name: "Brown University", colors: ["#503022", "#de3831"] },
  csueb: { name: "Cal State East Bay", colors: ["#c62232", "#20242b"] },
  cbu: {
    name: "California Baptist University",
    colors: ["#152c55", "#e6b53b"],
  },
  chapman: { name: "Chapman University", colors: ["#a21d33", "#26282a"] },
  utahTech: {
    name: "Dixie State University (now Utah Tech)",
    colors: ["#142e52", "#c02838"],
  },
  fit: {
    name: "Florida Institute of Technology",
    colors: ["#8b1028", "#cca85c"],
  },
  fpu: { name: "Fresno Pacific University", colors: ["#002e5d", "#ec7828"] },
  gannon: { name: "Gannon University", colors: ["#862633", "#ffcc33"] },
  gfu: { name: "George Fox University", colors: ["#172c4b", "#cdac63"] },
  gcu: { name: "Grand Canyon University", colors: ["#522398", "#e3e3e5"] },
  isu: { name: "Idaho State University", colors: ["#ef6627", "#252627"] },
  lc: { name: "Lewis & Clark College", colors: ["#282828", "#f57726"] },
  linfield: { name: "Linfield University", colors: ["#4a2880", "#cd2538"] },
  loras: { name: "Loras College", colors: ["#4d2d75", "#f6be3b"] },
  msu: { name: "Montana State University", colors: ["#002b5b", "#d5b068"] },
  nmsu: { name: "New Mexico State University", colors: ["#861637", "#ececec"] },
  ndc: { name: "Notre Dame College (Ohio)", colors: ["#153b75", "#f3b434"] },
  plu: { name: "Pacific Lutheran University", colors: ["#232628", "#f2bd38"] },
  pepperdine: { name: "Pepperdine University", colors: ["#123663", "#f77332"] },
  seattleU: { name: "Seattle University", colors: ["#ad1c2d", "#f6f6f6"] },
  swocc: {
    name: "Southwestern Oregon Community College",
    colors: ["#153462", "#64b7e6"],
  },
  usafa: { name: "U.S. Air Force Academy", colors: ["#143d8b", "#c0c1c6"] },
  uaf: {
    name: "University of Alaska Fairbanks",
    colors: ["#184478", "#ffcc33"],
  },
  idaho: { name: "University of Idaho", colors: ["#242628", "#c7ab6a"] },
  unlv: {
    name: "University of Nevada, Las Vegas",
    colors: ["#c92834", "#b1b3b3"],
  },
  unm: { name: "University of New Mexico", colors: ["#ba0c2f", "#a8aaad"] },
  ups: { name: "University of Puget Sound", colors: ["#6b1f32", "#e9e5df"] },
  redlands: { name: "University of Redlands", colors: ["#711d35", "#c5c8c9"] },
  utah: { name: "University of Utah", colors: ["#cc1625", "#24262b"] },
  uw: { name: "University of Washington", colors: ["#4b2e83", "#e8d3a2"] },
  utpb: {
    name: "University of Texas Permian Basin",
    colors: ["#e26024", "#24262b"],
  },
  wsu: { name: "Washington State University", colors: ["#981e32", "#a7acb0"] },
  wcu: { name: "Western Colorado University", colors: ["#b32338", "#a8b0b7"] },
  westmont: { name: "Westmont College", colors: ["#821e33", "#e4bb53"] },
  wheaton: {
    name: "Wheaton College (Illinois)",
    colors: ["#183a64", "#f28328"],
  },
  whitman: { name: "Whitman College", colors: ["#123965", "#63b6d4"] },
  whitworth: { name: "Whitworth University", colors: ["#bf202f", "#27272b"] },
} as const;

export type CollegeSwimmer = {
  name: string;
  alias?: string;
  athleteId: string | null;
  swimcloudId?: number;
  teams: {
    college: keyof typeof colleges;
    source: string;
    club?: boolean;
  }[];
};

export const collegeSwimmers: CollegeSwimmer[] = [
  {
    name: "Alex Baker",
    alias: "AB Baker",
    athleteId: null,
    swimcloudId: 293454,
    teams: [
      {
        college: "plu",
        source:
          "https://golutes.com/sports/mens-swimming-and-diving/roster/alex-baker/1602",
      },
    ],
  },
  {
    name: "Rebecca Bay",
    athleteId: "hytek_ath_2d034b260655cd7c55d88880",
    swimcloudId: 357665,
    teams: [
      {
        college: "csueb",
        source:
          "https://eastbaypioneers.com/sports/womens-swimming-and-diving/roster/rebecca-bay/4180",
      },
    ],
  },
  {
    name: "Samantha Bennett",
    alias: "Sam Bennett",
    athleteId: "hytek_ath_05805b3d0563f1d905cb8d0b",
    swimcloudId: 98089,
    teams: [
      {
        college: "wsu",
        source:
          "https://wsucougars.com/sports/womens-swimming/roster/season/2010-11",
      },
    ],
  },
  {
    name: "Kayli Brown",
    alias: "Kaylin Brown",
    athleteId: "athlete_gomotion_c80bbf37c7c22b0e5a3a0dce",
    swimcloudId: 372492,
    teams: [
      {
        college: "ups",
        source:
          "https://loggerathletics.com/sports/swimming/roster/kayli-brown/5780",
      },
    ],
  },
  {
    name: "Hannah Bruggman",
    athleteId: "athlete_gomotion_458a12794bfd50b773b012cc",
    swimcloudId: 211802,
    teams: [
      {
        college: "wsu",
        source:
          "https://wsucougars.com/news/2016/10/21/cougars-downed-by-no-9-california",
      },
    ],
  },
  {
    name: "Kelsey Bruggman",
    athleteId: "hytek_ath_0eb4be8589df846c588de20c",
    swimcloudId: 88993,
    teams: [
      {
        college: "wsu",
        source: "https://www.swimcloud.com/swimmer/88993/",
      },
    ],
  },
  {
    name: "Jackson Calloway",
    athleteId: "hytek_ath_fc25ab8ad4ad040524373b44",
    swimcloudId: 576923,
    teams: [
      {
        college: "fpu",
        source:
          "https://www.fpusunbirds.com/sports/swimming-and-diving/roster/jackson-calloway/6246",
      },
    ],
  },
  {
    name: "Trenten Calloway",
    alias: "Trent Calloway",
    athleteId: "hytek_ath_2da7cc7bd1d1d6c1d5e46713",
    swimcloudId: 1599612,
    teams: [
      {
        college: "chapman",
        source:
          "https://athletics.chapman.edu/sports/swimming-and-diving/roster/trent-calloway/9692",
      },
    ],
  },
  {
    name: "Marieka Campbell",
    athleteId: "hytek_ath_09ae43f11d9a4082f8cfbda3",
    swimcloudId: 3090407,
    teams: [
      {
        college: "redlands",
        source:
          "https://goredlands.com/sports/swimming-and-diving/roster/marieka-campbell/10742",
      },
    ],
  },
  {
    name: "Molly Coonfield",
    athleteId: "hytek_ath_29010dc631fa924ca7394a43",
    swimcloudId: 1040693,
    teams: [
      {
        college: "msu",
        club: true,
        source: "https://www.swimcloud.com/swimmer/1040693/",
      },
    ],
  },
  {
    name: "Charlie Cutter",
    athleteId: "hytek_ath_33ddf9bdcd34c78c724b47a6",
    swimcloudId: 455837,
    teams: [
      {
        college: "plu",
        source:
          "https://golutes.com/sports/mens-swimming-and-diving/roster/charlie-cutter/10830",
      },
    ],
  },
  {
    name: "Christian Cutter",
    athleteId: "hytek_ath_b914db62af1cf9c111696730",
    swimcloudId: 455850,
    teams: [
      {
        college: "plu",
        source:
          "https://golutes.com/sports/mens-swimming-and-diving/roster/christian--cutter/9472",
      },
    ],
  },
  {
    name: "Gabrielle Davy",
    athleteId: "hytek_ath_1e7ced9da5910f7f62d69397",
    swimcloudId: 401261,
    teams: [
      {
        college: "wcu",
        source:
          "https://gomountaineers.com/sports/womens-swimming-and-diving/roster/gabrielle-davy/5511",
      },
      {
        college: "uaf",
        source:
          "https://alaskananooks.com/sports/womens-swimming-and-diving/roster/gabrielle-davy/3390",
      },
    ],
  },
  {
    name: "Brooklyn Dressel",
    athleteId: "hytek_ath_8c1f1cb0bd2a43924039fde7",
    swimcloudId: 460963,
    teams: [
      {
        college: "csueb",
        source:
          "https://eastbaypioneers.com/sports/womens-swimming-and-diving/roster/brooklyn-dressel/5113",
      },
    ],
  },
  {
    name: "Isabelle Dressel",
    athleteId: "hytek_ath_fdff8ee30e8300e4dee8499d",
    swimcloudId: 334154,
    teams: [
      {
        college: "brown",
        source:
          "https://brownbears.com/sports/womens-swimming-and-diving/roster/isabelle-dressel/8753",
      },
    ],
  },
  {
    name: "Rae Ann Dressel",
    athleteId: "hytek_ath_1b05ef0a944247f68a7686b8",
    swimcloudId: 455848,
    teams: [
      {
        college: "unlv",
        source:
          "https://unlvrebels.com/sports/swimming-and-diving/roster/rae-ann-dressel/13345",
      },
      {
        college: "fit",
        source:
          "https://floridatechsports.com/sports/womens-swimming-and-diving/roster/rae-ann-dressel/17559",
      },
      {
        college: "csueb",
        source:
          "https://eastbaypioneers.com/sports/womens-swimming-and-diving/roster/rae-ann-dressel/5933",
      },
    ],
  },
  {
    name: "Alice Eifert",
    athleteId: "hytek_ath_b239708b30106445500aab3e",
    swimcloudId: 545392,
    teams: [
      {
        college: "utpb",
        source:
          "https://utpbfalcons.com/sports/womens-swimming-and-diving/roster/alice-eifert/4288",
      },
    ],
  },
  {
    name: "Austin Elwyn",
    athleteId: "hytek_ath_9a8963525e8b19a992c681ff",
    swimcloudId: 1775729,
    teams: [
      {
        college: "whitworth",
        source:
          "https://whitworthpirates.com/sports/swimming-and-diving/roster/austin-elwyn/10173",
      },
    ],
  },
  {
    name: "Connor Elwyn",
    athleteId: "athlete_gomotion_b2de99e5b272219348c6135b",
    swimcloudId: 419164,
    teams: [
      {
        college: "utah",
        source:
          "https://utahutes.com/sports/mens-swimming-and-diving/roster/connor-elwyn/11086",
      },
    ],
  },
  {
    name: "Rami Escure",
    athleteId: "hytek_ath_32aa00003c77a833f41ce246",
    swimcloudId: 844254,
    teams: [
      {
        college: "swocc",
        source:
          "https://swoccathletics.com/sports/swimming-and-diving/roster/rami-escure/2640",
      },
    ],
  },
  {
    name: "Benjamin Grigsby",
    athleteId: "hytek_ath_b89ed36d73f841d628c30f26",
    swimcloudId: 1032447,
    teams: [
      {
        college: "uw",
        club: true,
        source: "https://www.swimcloud.com/swimmer/1032447/",
      },
    ],
  },
  {
    name: "Daniel-Mathew Gutzwiler",
    alias: "Danny Gutzwiler",
    athleteId: "hytek_ath_d977219678fff6f8868b2e2f",
    swimcloudId: 814744,
    teams: [
      {
        college: "ndc",
        source:
          "https://notredamefalcons.com/sports/mens-swimming-and-diving/roster/danny-gutzwiler/10631",
      },
    ],
  },
  {
    name: "Kathryn Gyde",
    athleteId: "hytek_ath_9bb79822dbf88cd4ca1095ba",
    swimcloudId: 1507145,
    teams: [
      {
        college: "nmsu",
        source:
          "https://nmstatesports.com/sports/womens-swimming-and-diving/roster/kathryn-gyde/10082",
      },
      {
        college: "wsu",
        source:
          "https://wsucougars.com/news/2025/11/19/revitt-and-200-free-relay-post-wins-wsu-sits-second-at-hawkeye-invite",
      },
    ],
  },
  {
    name: "Jordan Hartley",
    athleteId: "hytek_ath_4d193c1a608d303eb8a64f7d",
    swimcloudId: 419165,
    teams: [
      {
        college: "unm",
        source: "https://golobos.com/sports/wswim/roster/player/jordan-hartley",
      },
    ],
  },
  {
    name: "Kelly Hartman",
    athleteId: "hytek_ath_d1d7d2a04843814566a74da5",
    swimcloudId: 211862,
    teams: [
      {
        college: "seattleU",
        source:
          "https://goseattleu.com/news/2015/12/6/school-record-highlights-saturday-redhawk-womens-swim-meet",
      },
    ],
  },
  {
    name: "Emma Knott",
    athleteId: "athlete_gomotion_b30a92d52913bf2e0d903db5",
    swimcloudId: 1155860,
    teams: [
      {
        college: "csueb",
        source:
          "https://eastbaypioneers.com/sports/womens-swimming-and-diving/roster/emma-knott/5119",
      },
    ],
  },
  {
    name: "Josiah Lamb",
    athleteId: "hytek_ath_2680dd020887262490c0d67e",
    swimcloudId: 362840,
    teams: [
      {
        college: "wheaton",
        source:
          "https://athletics.wheaton.edu/sports/mens-swimming-and-diving/roster/josiah-lamb/4795",
      },
    ],
  },
  {
    name: "Ben Madson",
    alias: "Benjamin Madson",
    athleteId: "hytek_ath_e1b2b03287cf33459e6f51a3",
    swimcloudId: 1739598,
    teams: [
      {
        college: "cbu",
        source:
          "https://cbulancers.com/sports/mens-swimming-and-diving/roster/benjamin-madson/11168",
      },
      {
        college: "gcu",
        source:
          "https://gculopes.com/sports/mens-swimming-and-diving/roster/benjamin-madson/14807",
      },
    ],
  },
  {
    name: "Tage Madson",
    athleteId: "hytek_ath_d902d63ca4af7ea1a637d9a8",
    swimcloudId: 455776,
    teams: [
      {
        college: "utpb",
        source:
          "https://utpbfalcons.com/sports/mens-swimming-and-diving/roster/2021-22",
      },
      {
        college: "isu",
        club: true,
        source: "https://www.swimcloud.com/swimmer/455776/",
      },
    ],
  },
  {
    name: "Teague Monahan",
    athleteId: "hytek_ath_274c216c987570d2e1f7ae71",
    swimcloudId: 2770084,
    teams: [
      {
        college: "whitman",
        source:
          "https://whitmanblues.com/sports/swimming-and-diving/roster/teague-monahan/6378",
      },
    ],
  },
  {
    name: "Tessa Orozco",
    athleteId: "athlete_gomotion_95dd211c533cab95746654e7",
    swimcloudId: 496415,
    teams: [
      {
        college: "loras",
        source:
          "https://duhawks.com/sports/womens-swimming-and-diving/roster/tessa-orozco/7240",
      },
      {
        college: "gfu",
        source:
          "https://athletics.georgefox.edu/sports/swimming/roster/tessa-orozco/2347",
      },
      {
        college: "appstate",
        club: true,
        source: "https://www.swimcloud.com/swimmer/496415/",
      },
    ],
  },
  {
    name: "Connor Osterlund",
    athleteId: "hytek_ath_1895e80014add6f9b0a258e3",
    teams: [
      {
        college: "plu",
        source:
          "https://golutes.com/sports/mens-swimming-and-diving/roster/connor-osterlund/1592",
      },
    ],
  },
  {
    name: "Audrey Parrish",
    alias: "Audrey Hyde",
    athleteId: "athlete_gomotion_ff3304c10336b725080d897d",
    swimcloudId: 334297,
    teams: [
      {
        college: "utahTech",
        source:
          "https://utahtechtrailblazers.com/sports/womens-swimming-and-diving/roster/audrey-hyde/7292",
      },
    ],
  },
  {
    name: "Haily Payne",
    athleteId: "athlete_gomotion_a5aaceb8e36598e3785e7804",
    swimcloudId: 455902,
    teams: [
      {
        college: "utah",
        source:
          "https://utahutes.com/sports/womens-swimming-and-diving/roster/haily-payne/13529",
      },
    ],
  },
  {
    name: "Aurelia Ribellia",
    athleteId: "hytek_ath_9b913fba0e33b6b0f4716f51",
    swimcloudId: 2800313,
    teams: [
      {
        college: "gannon",
        source:
          "https://gannonsports.com/sports/womens-swimming-and-diving/roster/aurelia-ribellia/12101",
      },
    ],
  },
  {
    name: "Aidan Ringel",
    athleteId: "hytek_ath_b1f2657e7af2524bbe03642f",
    swimcloudId: 2309346,
    teams: [
      {
        college: "lc",
        source:
          "https://golcathletics.com/sports/swimming-and-diving/roster/aidan-ringel/7215",
      },
    ],
  },
  {
    name: "Sharlene Rinker",
    athleteId: "hytek_ath_0dfcbd6e98b89a4282730a8f",
    swimcloudId: 212048,
    teams: [
      {
        college: "whitworth",
        source:
          "https://whitworthpirates.com/sports/swimming-and-diving/roster/sharlene-rinker/2052",
      },
    ],
  },
  {
    name: "Abigail Roche",
    alias: "Abby Roche",
    athleteId: "hytek_ath_4a0d7588b87b30dc19c4d598",
    swimcloudId: 1330364,
    teams: [
      {
        college: "gfu",
        source:
          "https://athletics.georgefox.edu/sports/swimming/roster/abby-roche/9014",
      },
    ],
  },
  {
    name: "Helen Schumaker",
    athleteId: "hytek_ath_c7c9f6dde051cf38df37f6d0",
    swimcloudId: 1599669,
    teams: [
      {
        college: "idaho",
        source:
          "https://govandals.com/sports/womens-swimming-and-diving/roster/helen-schumaker/8547",
      },
    ],
  },
  {
    name: "Sadie Sullivan",
    athleteId: "hytek_ath_b496a9332ec5e8d5117f7c1f",
    swimcloudId: 2535322,
    teams: [
      {
        college: "westmont",
        source:
          "https://athletics.westmont.edu/sports/womens-swimming-and-diving/roster/sadie-sullivan/10237",
      },
    ],
  },
  {
    name: "Lindsay Sutton",
    athleteId: "hytek_ath_c4295cab986a0b1eb164ed20",
    swimcloudId: 2697483,
    teams: [
      {
        college: "whitworth",
        source:
          "https://whitworthpirates.com/sports/swimming-and-diving/roster/lindsay-sutton/10200",
      },
    ],
  },
  {
    name: "Evan VanderSluis",
    athleteId: "hytek_ath_a51be3e40cb5dfb99fa528f1",
    swimcloudId: 1077765,
    teams: [
      {
        college: "byu",
        source:
          "https://byucougars.com/sports/mens-swimming-and-diving/roster/player/evan-vandersluis",
      },
    ],
  },
  {
    name: "Hannah VanHeyningen",
    athleteId: "athlete_gomotion_7733879023b742247208e1d0",
    swimcloudId: 374173,
    teams: [
      {
        college: "plu",
        source:
          "https://golutes.com/sports/womens-swimming-and-diving/roster/hannah-vanheyningen/9470",
      },
    ],
  },
  {
    name: "Ian Walsh",
    athleteId: "hytek_ath_1f12a73e69278ba041454c14",
    swimcloudId: 941799,
    teams: [
      {
        college: "whitman",
        source:
          "https://whitmanblues.com/sports/swimming-and-diving/roster/ian-walsh/4812",
      },
    ],
  },
  {
    name: "Cameron Wheeler",
    alias: "Cam Wheeler",
    athleteId: "hytek_ath_bd9d34266144843356cd74c0",
    swimcloudId: 461084,
    teams: [
      {
        college: "linfield",
        source:
          "https://golinfieldwildcats.com/sports/swimming-and-diving/roster/cam-wheeler/17383",
      },
    ],
  },
  {
    name: "Jessica Wierzbicki",
    alias: "Jess Wierzbicki",
    athleteId: "hytek_ath_2817abd52a876da1f3720e83",
    swimcloudId: 305107,
    teams: [
      {
        college: "usafa",
        source:
          "https://goairforcefalcons.com/sports/womens-swimming-and-diving/roster/jess-wierzbicki/6774",
      },
    ],
  },
  {
    name: "Rachel Wilt",
    athleteId: "hytek_ath_5c507d37df2f21e4cf2bf21f",
    swimcloudId: 211806,
    teams: [
      {
        college: "pepperdine",
        source:
          "https://pepperdinewaves.com/sports/womens-swimming-and-diving/roster/rachel-wilt/1492",
      },
    ],
  },
];
