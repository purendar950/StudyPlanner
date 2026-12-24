import type { CurrentAffairsQuiz } from "./types";

export const spaceQuiz: CurrentAffairsQuiz = {
  id: "space-missiles-technology",
  number: 5,
  title: "Space, Missiles and Technology",
  shortTitle: "Space, Missiles & Tech",
  subtitle: "ISRO Missions · Space in 2026 · Gaganyaan & Astronauts · Missile Types & Ranges",
  icon: "rocket",
  tone: "teal",
  questions: [
    {
      id: "sc-01",
      q: "ISRO was formed on which date?",
      options: ["15 August 1969","15 August 1958","15 August 1947","23 August 1975"],
      answer: 0,
      solution:
        "ISRO was formed on 15 August 1969 and has its headquarters in Bengaluru. Dr Vikram Sarabhai is the father of the Indian space programme.",
    },
    {
      id: "sc-02",
      q: "Where is the headquarters of ISRO located?",
      options: ["Sriharikota","New Delhi","Bengaluru","Hyderabad"],
      answer: 2,
      solution:
        "ISRO was formed on 15 August 1969 and is headquartered in Bengaluru, Karnataka. ISRO's launch centre is at Sriharikota, Andhra Pradesh.",
    },
    {
      id: "sc-03",
      q: "Who is known as the father of the Indian space programme?",
      options: ["Dr A. P. J. Abdul Kalam","Dr V. Narayanan","Dr Vikram Sarabhai","Dr Homi J. Bhabha"],
      answer: 2,
      solution:
        "Dr Vikram Sarabhai is called the father of the Indian space programme. ISRO was formed on 15 August 1969 and is headquartered in Bengaluru.",
    },
    {
      id: "sc-04",
      q: "Aryabhata was launched on which date?",
      options: ["19 April 1975","22 July 2019","22 October 2008","5 November 2013"],
      answer: 0,
      solution:
        "Aryabhata was launched on 19 April 1975. It was India's first satellite and was launched on a Soviet rocket.",
    },
    {
      id: "sc-05",
      q: "Which was India's first satellite?",
      options: ["Aryabhata","Bhaskara","Rohini","INSAT-1A"],
      answer: 0,
      solution:
        "Aryabhata, launched on 19 April 1975 on a Soviet rocket, was India's first satellite.",
    },
    {
      id: "sc-06",
      q: "India's first satellite Aryabhata was launched on which country's rocket?",
      options: ["Soviet Union","France","USA","Japan"],
      answer: 0,
      solution:
        "Aryabhata, India's first satellite, was launched on 19 April 1975 on a Soviet rocket.",
    },
    {
      id: "sc-07",
      q: "Chandrayaan-1 was launched on which date?",
      options: ["22 October 2008","2 September 2023","14 July 2023","22 July 2019"],
      answer: 0,
      solution:
        "Chandrayaan-1 was launched on 22 October 2008. It confirmed the presence of water molecules on the Moon.",
    },
    {
      id: "sc-08",
      q: "Which mission confirmed the presence of water molecules on the Moon?",
      options: ["Chandrayaan-2","Chandrayaan-3","Chandrayaan-1","Mangalyaan"],
      answer: 2,
      solution:
        "Chandrayaan-1 (launched 22 October 2008) confirmed water molecules on the Moon. Chandrayaan-3 later landed near the Moon's south pole on 23 August 2023.",
    },
    {
      id: "sc-09",
      q: "Mangalyaan (Mars Orbiter Mission) was launched on which date?",
      options: ["24 September 2014","30 December 2024","22 October 2008","5 November 2013"],
      answer: 3,
      solution:
        "Mangalyaan (MOM) was launched on 5 November 2013 and entered Mars orbit on 24 September 2014.",
    },
    {
      id: "sc-10",
      q: "Mangalyaan entered the orbit of Mars on which date?",
      options: ["24 September 2014","22 October 2008","5 November 2013","14 July 2023"],
      answer: 0,
      solution:
        "Mangalyaan (MOM), launched on 5 November 2013, entered Mars orbit on 24 September 2014.",
    },
    {
      id: "sc-11",
      q: "Chandrayaan-2 was launched on which date?",
      options: ["22 October 2008","14 July 2023","23 August 2023","22 July 2019"],
      answer: 3,
      solution:
        "Chandrayaan-2 was launched on 22 July 2019. Its orbiter worked, but the lander failed to land.",
    },
    {
      id: "sc-12",
      q: "What was the outcome of Chandrayaan-2?",
      options: ["The rover landed but the orbiter failed","The launch failed completely","The orbiter worked, but the lander failed to land","Both orbiter and lander succeeded"],
      answer: 2,
      solution:
        "Chandrayaan-2 (launched 22 July 2019) had a working orbiter, but its lander failed to land. Chandrayaan-3 later achieved a soft landing on 23 August 2023.",
    },
    {
      id: "sc-13",
      q: "Chandrayaan-3 was launched on which date?",
      options: ["23 August 2023","14 July 2023","22 July 2019","2 September 2023"],
      answer: 1,
      solution:
        "Chandrayaan-3 was launched on 14 July 2023 and landed near the south pole of the Moon on 23 August 2023.",
    },
    {
      id: "sc-14",
      q: "Chandrayaan-3 landed on the Moon on which date?",
      options: ["14 July 2023","23 August 2023","22 July 2019","2 September 2023"],
      answer: 1,
      solution:
        "Chandrayaan-3 landed near the south pole of the Moon on 23 August 2023. Its lander was named Vikram and rover Pragyan. National Space Day is observed on 23 August.",
    },
    {
      id: "sc-15",
      q: "Chandrayaan-3 landed near which region of the Moon?",
      options: ["Far side of the Moon","Equator","South pole","North pole"],
      answer: 2,
      solution:
        "Chandrayaan-3 landed near the Moon's south pole on 23 August 2023. The lander was Vikram and the rover was Pragyan.",
    },
    {
      id: "sc-16",
      q: "What was the name of the Chandrayaan-3 lander?",
      options: ["Aryabhata","Pragyan","Vikram","Vyommitra"],
      answer: 2,
      solution:
        "Chandrayaan-3's lander was named Vikram and its rover was named Pragyan. It landed near the lunar south pole on 23 August 2023.",
    },
    {
      id: "sc-17",
      q: "What was the name of the Chandrayaan-3 rover?",
      options: ["Pragyan","Aryabhata","Vyommitra","Vikram"],
      answer: 0,
      solution:
        "The Chandrayaan-3 rover was named Pragyan. The lander was named Vikram. Chandrayaan-3 landed on 23 August 2023 near the Moon's south pole.",
    },
    {
      id: "sc-18",
      q: "Aditya-L1 was launched on which date?",
      options: ["30 July 2025","14 July 2023","2 September 2023","30 December 2024"],
      answer: 2,
      solution:
        "Aditya-L1 was launched on 2 September 2023. It studies the Sun from the L1 point.",
    },
    {
      id: "sc-19",
      q: "Aditya-L1 studies the Sun from which point?",
      options: ["Lunar orbit","L2 point","Geostationary orbit","L1 point"],
      answer: 3,
      solution:
        "Aditya-L1, launched on 2 September 2023, studies the Sun from the L1 point.",
    },
    {
      id: "sc-20",
      q: "SpaDeX was launched on which date?",
      options: ["30 July 2025","16 January 2025","30 December 2024","2 September 2023"],
      answer: 2,
      solution:
        "SpaDeX was launched on 30 December 2024 and docked on 16 January 2025. India became the 4th country to achieve space docking.",
    },
    {
      id: "sc-21",
      q: "SpaDeX achieved docking on which date?",
      options: ["23 August 2023","30 December 2024","30 July 2025","16 January 2025"],
      answer: 3,
      solution:
        "SpaDeX was launched on 30 December 2024 and achieved docking on 16 January 2025, making India the 4th country to do it.",
    },
    {
      id: "sc-22",
      q: "With SpaDeX's success, India became which country to achieve space docking?",
      options: ["4th","3rd","5th","2nd"],
      answer: 0,
      solution:
        "SpaDeX (launched 30 December 2024) docked on 16 January 2025, making India the 4th country to achieve docking.",
    },
    {
      id: "sc-23",
      q: "NISAR was launched on which date?",
      options: ["30 July 2025","30 December 2024","30 July 2026","16 January 2025"],
      answer: 0,
      solution:
        "NISAR was launched on 30 July 2025 on GSLV-F16. It is a joint satellite of NASA and ISRO.",
    },
    {
      id: "sc-24",
      q: "NISAR is a joint satellite mission of ISRO and which space agency?",
      options: ["ESA","NASA","JAXA","Roscosmos"],
      answer: 1,
      solution:
        "NISAR is a joint satellite of NASA and ISRO, launched on 30 July 2025 on GSLV-F16.",
    },
    {
      id: "sc-25",
      q: "NISAR was launched on which rocket?",
      options: ["GSLV-F16","PSLV-C62","GSLV-F18","GSLV-F17"],
      answer: 0,
      solution:
        "NISAR, the joint NASA–ISRO satellite, was launched on 30 July 2025 on GSLV-F16.",
    },
    {
      id: "sc-26",
      q: "Which space mission failed on 12 January 2026?",
      options: ["PSLV-C62","GSLV-F17","GSLV-F16","GSLV-F18"],
      answer: 0,
      solution:
        "The PSLV-C62 mission failed on 12 January 2026. Later in 2026, GSLV-F17 launched EOS-05 and GSLV-F18 launched NVS-03.",
    },
    {
      id: "sc-27",
      q: "On 18 July 2026, which rocket reached orbit and belongs to which private company?",
      options: ["GSLV-F17 of ISRO","Aryabhata of ISRO","PSLV-C62 of ISRO","Vikram-1 of Skyroot"],
      answer: 3,
      solution:
        "On 18 July 2026, Vikram-1 of the company Skyroot reached orbit. In 2026, PSLV-C62 failed (12 January), GSLV-F17 launched EOS-05 (4 September) and GSLV-F18 launched NVS-03 (30 October).",
    },
    {
      id: "sc-28",
      q: "On 4 September 2026, which rocket launched the EOS-05 satellite?",
      options: ["GSLV-F16","PSLV-C62","GSLV-F18","GSLV-F17"],
      answer: 3,
      solution:
        "GSLV-F17 launched the EOS-05 satellite on 4 September 2026. GSLV-F18 launched NVS-03 on 30 October 2026.",
    },
    {
      id: "sc-29",
      q: "On 30 October 2026, GSLV-F18 launched which satellite?",
      options: ["EOS-05","NVS-03","NISAR","Aryabhata"],
      answer: 1,
      solution:
        "On 30 October 2026, GSLV-F18 launched NVS-03 for NavIC. GSLV-F17 had launched EOS-05 on 4 September 2026.",
    },
    {
      id: "sc-30",
      q: "NVS-03, launched on 30 October 2026, is associated with which system?",
      options: ["NavIC","NISAR","Gaganyaan","SpaDeX"],
      answer: 0,
      solution:
        "NVS-03 was launched by GSLV-F18 on 30 October 2026 for NavIC, India's own navigation system. On 4 September 2026, GSLV-F17 launched EOS-05.",
    },
    {
      id: "sc-31",
      q: "Gaganyaan is India's first what?",
      options: ["Human space mission","Solar mission","Lunar rover mission","Mars mission"],
      answer: 0,
      solution:
        "Gaganyaan is India's first human space mission. Its robot is named Vyommitra. Up to 24 December 2026, the first uncrewed flight had not taken place.",
    },
    {
      id: "sc-32",
      q: "What is the name of the robot in the Gaganyaan mission?",
      options: ["Vikram","Vyommitra","Pragyan","Aryabhata"],
      answer: 1,
      solution:
        "Vyommitra is the robot for Gaganyaan, India's first human space mission. The first uncrewed flight had not taken place up to 24 December 2026.",
    },
    {
      id: "sc-33",
      q: "What was the status of Gaganyaan's first uncrewed flight up to 24 December 2026?",
      options: ["It failed on the launch pad","It had not taken place yet","It was successfully completed in 2025","It was completed in 2024"],
      answer: 1,
      solution:
        "Up to 24 December 2026, Gaganyaan's first uncrewed flight had not taken place. Gaganyaan is India's first human space mission and its robot is Vyommitra.",
    },
    {
      id: "sc-34",
      q: "Who was the first Indian to travel into space, in which year?",
      options: ["Kalpana Chawla, 1997","Rakesh Sharma, 1984","Shubhanshu Shukla, 2025","Rakesh Sharma, 1975"],
      answer: 1,
      solution:
        "Rakesh Sharma was the first Indian in space, in 1984. Shubhanshu Shukla became the second Indian in space and the first Indian to visit the ISS.",
    },
    {
      id: "sc-35",
      q: "Who was the second Indian to travel into space?",
      options: ["Ravish Malhotra","Shubhanshu Shukla","Rakesh Sharma","Kalpana Chawla"],
      answer: 1,
      solution:
        "Shubhanshu Shukla was the second Indian in space and the first Indian to visit the International Space Station (ISS). He flew on the Axiom-4 mission in June 2025 and was awarded the Ashoka Chakra in 2026.",
    },
    {
      id: "sc-36",
      q: "Who was the first Indian to visit the International Space Station (ISS)?",
      options: ["Sunita Williams","Ravish Malhotra","Shubhanshu Shukla","Rakesh Sharma"],
      answer: 2,
      solution:
        "Shubhanshu Shukla became the first Indian to visit the ISS on the Axiom-4 mission in June 2025. He is the second Indian in space after Rakesh Sharma (1984).",
    },
    {
      id: "sc-37",
      q: "Shubhanshu Shukla visited the ISS as part of which mission, and when?",
      options: ["Axiom-4, June 2024","Gaganyaan-1, June 2025","Axiom-4, June 2025","Chandrayaan-3, 2023"],
      answer: 2,
      solution:
        "Shubhanshu Shukla visited the ISS on the Axiom-4 mission in June 2025. He was the first Indian to visit the ISS and the second Indian in space after Rakesh Sharma (1984).",
    },
    {
      id: "sc-38",
      q: "Which award was Shubhanshu Shukla honoured with in 2026?",
      options: ["Bharat Ratna","Padma Vibhushan","Param Vir Chakra","Ashoka Chakra"],
      answer: 3,
      solution:
        "Shubhanshu Shukla was awarded the Ashoka Chakra in 2026. He was the first Indian to visit the ISS, on Axiom-4 in June 2025, and is the second Indian in space after Rakesh Sharma (1984).",
    },
    {
      id: "sc-39",
      q: "Agni is which type of missile?",
      options: ["Surface-to-air missile","Air-to-air missile","Surface-to-surface ballistic missile","Anti-tank guided missile"],
      answer: 2,
      solution:
        "Agni is a surface-to-surface ballistic missile. Agni-I has a range of 700-1200 km, Agni-P 1000-2000 km and Agni-V more than 5000 km.",
    },
    {
      id: "sc-40",
      q: "What is the range of the Agni-I missile?",
      options: ["700-1200 km","500-700 km","1000-2000 km","More than 5000 km"],
      answer: 0,
      solution:
        "Agni-I is a surface-to-surface ballistic missile with a range of 700-1200 km. Agni-P has a range of 1000-2000 km and Agni-V more than 5000 km.",
    },
    {
      id: "sc-41",
      q: "What is the range of the Agni-P missile?",
      options: ["300-500 km","More than 5000 km","1000-2000 km","700-1200 km"],
      answer: 2,
      solution:
        "Agni-P is a surface-to-surface ballistic missile with a range of 1000-2000 km. Agni-I ranges 700-1200 km and Agni-V more than 5000 km.",
    },
    {
      id: "sc-42",
      q: "What is the range of the Agni-V missile?",
      options: ["1000-2000 km","700-1200 km","Less than 1000 km","More than 5000 km"],
      answer: 3,
      solution:
        "Agni-V is a surface-to-surface ballistic missile with a range of more than 5000 km. Agni-I ranges 700-1200 km and Agni-P 1000-2000 km.",
    },
    {
      id: "sc-43",
      q: "Prithvi is which type of missile?",
      options: ["Supersonic cruise missile","Air-to-air missile","Surface-to-surface ballistic missile (short range)","Surface-to-air missile"],
      answer: 2,
      solution:
        "Prithvi is a short-range surface-to-surface ballistic missile. It is one of the five missiles of the 1983 missile programme (PATNA).",
    },
    {
      id: "sc-44",
      q: "Akash is which type of missile?",
      options: ["Surface-to-air missile","Anti-tank missile","Air-to-air missile","Surface-to-surface ballistic missile"],
      answer: 0,
      solution:
        "Akash is a surface-to-air missile used for air defence. Trishul is also a surface-to-air missile, but with a short range.",
    },
    {
      id: "sc-45",
      q: "Trishul is which type of missile?",
      options: ["Short-range surface-to-air missile","Long-range surface-to-surface ballistic missile","Anti-tank guided missile","Supersonic cruise missile"],
      answer: 0,
      solution:
        "Trishul is a short-range surface-to-air missile. It is one of the five missiles of the 1983 missile programme (PATNA = Prithvi, Agni, Trishul, Nag, Akash).",
    },
    {
      id: "sc-46",
      q: "Nag is which type of missile?",
      options: ["Supersonic cruise missile","Air-to-air missile","Surface-to-air missile","Anti-tank guided missile"],
      answer: 3,
      solution:
        "Nag is an anti-tank guided missile. It is one of the five missiles of the 1983 missile programme (PATNA).",
    },
    {
      id: "sc-47",
      q: "Astra is which type of missile?",
      options: ["Air-to-air missile fired from fighter aircraft","Surface-to-air missile","Surface-to-surface ballistic missile","Anti-tank guided missile"],
      answer: 0,
      solution:
        "Astra is an air-to-air missile fired from fighter aircraft. It is different from Prithvi/Agni (surface-to-surface) and Akash/Trishul (surface-to-air).",
    },
    {
      id: "sc-48",
      q: "BrahMos is which type of missile?",
      options: ["Air-to-air missile","Subsonic ballistic missile","Anti-tank guided missile","Supersonic cruise missile"],
      answer: 3,
      solution:
        "BrahMos is a supersonic cruise missile developed by India and Russia. It is named after the rivers Brahmaputra and Moskva.",
    },
    {
      id: "sc-49",
      q: "BrahMos missile has been developed jointly by India and which country?",
      options: ["Russia","USA","France","Israel"],
      answer: 0,
      solution:
        "BrahMos is a supersonic cruise missile developed by India and Russia. It is named after the rivers Brahmaputra (India) and Moskva (Russia).",
    },
    {
      id: "sc-50",
      q: "BrahMos missile is named after which two rivers?",
      options: ["Brahmaputra and Mekong","Brahmaputra and Moskva","Brahmaputra and Mississippi","Beas and Moskva"],
      answer: 1,
      solution:
        "BrahMos is named after the rivers Brahmaputra and Moskva. It is a supersonic cruise missile developed by India and Russia.",
    },
    {
      id: "sc-51",
      q: "Which missile is fired from fighter aircraft?",
      options: ["Prithvi","Nag","Astra","Trishul"],
      answer: 2,
      solution:
        "Astra is an air-to-air missile fired from fighter aircraft. Prithvi is surface-to-surface, Trishul is surface-to-air and Nag is an anti-tank guided missile.",
    },
    {
      id: "sc-52",
      q: "Which of the following is an anti-tank guided missile?",
      options: ["Akash","Astra","Agni","Nag"],
      answer: 3,
      solution:
        "Nag is an anti-tank guided missile. Astra is air-to-air, Akash is surface-to-air and Agni is a surface-to-surface ballistic missile.",
    },
    {
      id: "sc-53",
      q: "Which of the following is NOT one of the five missiles of the 1983 missile programme?",
      options: ["Prithvi","Nag","BrahMos","Trishul"],
      answer: 2,
      solution:
        "The five missiles of the 1983 missile programme are remembered by the trick PATNA = Prithvi, Agni, Trishul, Nag, Akash. BrahMos is not one of them; it is a later supersonic cruise missile developed with Russia.",
    },
    {
      id: "sc-54",
      q: "The five missiles of the 1983 missile programme (PATNA) are which set?",
      options: ["Prithvi, Astra, Trishul, Nag, Akash","Prithvi, Agni, Trishul, Nag, BrahMos","Prithvi, Agni, Trishul, Nag, Akash","Prithvi, Agni, Astra, Nag, Akash"],
      answer: 2,
      solution:
        "The trick PATNA gives the five missiles of the 1983 missile programme: Prithvi, Agni, Trishul, Nag and Akash. BrahMos and Astra are not part of that list.",
    },
    {
      id: "sc-55",
      q: "ISRO's launch centre is located at which place?",
      options: ["New Delhi","Bengaluru, Karnataka","Thiruvananthapuram, Kerala","Sriharikota, Andhra Pradesh"],
      answer: 3,
      solution:
        "ISRO's launch centre is at Sriharikota, Andhra Pradesh. ISRO's headquarters is in Bengaluru.",
    },
    {
      id: "sc-56",
      q: "National Space Day in India is observed on which date?",
      options: ["28 February","23 August","22 December","15 August"],
      answer: 1,
      solution:
        "National Space Day is observed on 23 August. On this date in 2023, Chandrayaan-3 landed near the south pole of the Moon.",
    },
    {
      id: "sc-57",
      q: "NavIC is best described as what?",
      options: ["A human spaceflight robot","India's first lunar rover","A NASA-ISRO joint satellite","India's own navigation system"],
      answer: 3,
      solution:
        "NavIC is India's own navigation system. On 30 October 2026, GSLV-F18 launched NVS-03 for NavIC.",
    },
    {
      id: "sc-58",
      q: "DRDO was formed in which year?",
      options: ["1983","1975","1958","1969"],
      answer: 2,
      solution:
        "DRDO was formed in 1958 and has its headquarters in New Delhi. Its chairman (December 2026) is Jagannath Nayak.",
    },
    {
      id: "sc-59",
      q: "Where is the headquarters of DRDO located?",
      options: ["Bengaluru","New Delhi","Hyderabad","Pune"],
      answer: 1,
      solution:
        "DRDO was formed in 1958 and is headquartered in New Delhi. ISRO, by contrast, is headquartered in Bengaluru.",
    },
    {
      id: "sc-60",
      q: "INS Vikrant is significant as which of the following?",
      options: ["The first aircraft carrier built in India","The first ship to reach the Moon","India's first nuclear submarine","India's first destroyer"],
      answer: 0,
      solution:
        "INS Vikrant is the first aircraft carrier built in India. It is not connected to the INS Vikramaditya, which was a Russian-origin carrier.",
    },
    {
      id: "sc-61",
      q: "India's Pokhran nuclear tests were conducted in which years?",
      options: ["1974 and 1991","1974 and 1998","1964 and 1998","1971 and 1998"],
      answer: 1,
      solution:
        "Pokhran nuclear tests were conducted in 1974 and 1998 at Pokhran in Rajasthan.",
    },
    {
      id: "sc-62",
      q: "Pokhran, the site of India's nuclear tests in 1974 and 1998, is located in which state?",
      options: ["Gujarat","Rajasthan","Madhya Pradesh","Uttar Pradesh"],
      answer: 1,
      solution:
        "Pokhran is in Rajasthan. India's nuclear tests were conducted there in 1974 and 1998.",
    },
  ],
};
