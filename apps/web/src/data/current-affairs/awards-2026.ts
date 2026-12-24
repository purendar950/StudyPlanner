import type { CurrentAffairsQuiz } from "./types";

export const awardsQuiz: CurrentAffairsQuiz = {
  id: "awards-2026",
  number: 1,
  title: "Current Affairs: Awards 2026",
  shortTitle: "Awards 2026",
  subtitle: "Padma Awards · Nobel Prizes 2026 · Jnanpith, Dadasaheb Phalke, Booker, Oscar & Khel Ratna",
  icon: "award",
  tone: "amber",
  questions: [
    {
      id: "aw-01",
      q: "Padma awards are announced on which occasion every year?",
      options: ["Gandhi Jayanti","Constitution Day","Independence Day","Republic Day"],
      answer: 3,
      solution:
        "Padma awards are announced on Republic Day. Their order of rank is: Bharat Ratna → Padma Vibhushan → Padma Bhushan → Padma Shri.",
    },
    {
      id: "aw-02",
      q: "Which is the correct order (highest to lowest) of India's civilian awards?",
      options: ["Bharat Ratna → Padma Shri → Padma Bhushan → Padma Vibhushan","Bharat Ratna → Padma Bhushan → Padma Vibhushan → Padma Shri","Padma Vibhushan → Bharat Ratna → Padma Bhushan → Padma Shri","Bharat Ratna → Padma Vibhushan → Padma Bhushan → Padma Shri"],
      answer: 3,
      solution:
        "The order of rank is Bharat Ratna → Padma Vibhushan → Padma Bhushan → Padma Shri. Padma Vibhushan is the second-highest civilian award and Padma Shri is the fourth-highest.",
    },
    {
      id: "aw-03",
      q: "How many Padma awards were given in total in 2026?",
      options: ["121","141","151","131"],
      answer: 3,
      solution:
        "In 2026 a total of 131 Padma awards were given: 5 Padma Vibhushan, 13 Padma Bhushan and 113 Padma Shri.",
    },
    {
      id: "aw-04",
      q: "How many Padma Bhushan awards were given in 2026?",
      options: ["113","5","13","131"],
      answer: 2,
      solution:
        "Of the 131 Padma awards in 2026, 13 were Padma Bhushan (5 were Padma Vibhushan and 113 were Padma Shri).",
    },
    {
      id: "aw-05",
      q: "How many Padma Shri awards were given in 2026?",
      options: ["13","113","131","5"],
      answer: 1,
      solution:
        "In 2026, 113 Padma Shri awards were given out of the total 131 Padma awards. The remaining were 5 Padma Vibhushan and 13 Padma Bhushan.",
    },
    {
      id: "aw-06",
      q: "How many Padma Vibhushan awards were given in 2026?",
      options: ["5","31","13","3"],
      answer: 0,
      solution:
        "Five Padma Vibhushan awards were given in 2026: Dharmendra (posthumous), N. Rajam, K. T. Thomas, P. Narayanan and V. S. Achuthanandan (posthumous).",
    },
    {
      id: "aw-07",
      q: "Which is the second-highest civilian award of India?",
      options: ["Bharat Ratna","Padma Shri","Padma Bhushan","Padma Vibhushan"],
      answer: 3,
      solution:
        "The second-highest civilian award is Padma Vibhushan. The order is Bharat Ratna → Padma Vibhushan → Padma Bhushan → Padma Shri.",
    },
    {
      id: "aw-08",
      q: "Dharmendra, the Padma Vibhushan 2026 awardee, was honoured in which field?",
      options: ["Sports","Public affairs","Literature and education","Art"],
      answer: 3,
      solution:
        "Dharmendra was awarded Padma Vibhushan 2026 posthumously in the field of Art. He belonged to Maharashtra.",
    },
    {
      id: "aw-09",
      q: "Dharmendra, who received Padma Vibhushan 2026 posthumously, belonged to which state?",
      options: ["Punjab","Kerala","Maharashtra","Uttar Pradesh"],
      answer: 2,
      solution:
        "Dharmendra, honoured posthumously with Padma Vibhushan 2026 for Art, was from Maharashtra.",
    },
    {
      id: "aw-10",
      q: "Dharmendra was conferred which award posthumously in 2026?",
      options: ["Padma Vibhushan","Padma Bhushan","Bharat Ratna","Padma Shri"],
      answer: 0,
      solution:
        "Dharmendra received Padma Vibhushan 2026 posthumously in the field of Art (Maharashtra). Only five Padma Vibhushan awards were given in 2026.",
    },
    {
      id: "aw-11",
      q: "N. Rajam, a Padma Vibhushan 2026 awardee, is a renowned exponent of which instrument?",
      options: ["Santoor","Sitar","Violin","Tabla"],
      answer: 2,
      solution:
        "N. Rajam is a violinist. She received Padma Vibhushan 2026 in the field of Art and belongs to Uttar Pradesh.",
    },
    {
      id: "aw-12",
      q: "N. Rajam, Padma Vibhushan 2026 awardee, belongs to which state?",
      options: ["Uttar Pradesh","Kerala","Tamil Nadu","Maharashtra"],
      answer: 0,
      solution:
        "N. Rajam (violin, Art) is from Uttar Pradesh. Out of the 5 Padma Vibhushan awardees in 2026, three are from Kerala.",
    },
    {
      id: "aw-13",
      q: "K. T. Thomas, Padma Vibhushan 2026 awardee, was honoured in which field?",
      options: ["Art","Public affairs","Literature and education","Trade and industry"],
      answer: 1,
      solution:
        "K. T. Thomas received Padma Vibhushan 2026 in the field of Public affairs. He is from Kerala.",
    },
    {
      id: "aw-14",
      q: "K. T. Thomas, a Padma Vibhushan 2026 awardee, belongs to which state?",
      options: ["Maharashtra","Karnataka","Kerala","Uttar Pradesh"],
      answer: 2,
      solution:
        "K. T. Thomas (Public affairs) is from Kerala. Kerala accounts for three of the five Padma Vibhushan awardees in 2026.",
    },
    {
      id: "aw-15",
      q: "P. Narayanan, Padma Vibhushan 2026 awardee, was honoured in which field?",
      options: ["Sports","Art","Literature and education","Public affairs"],
      answer: 2,
      solution:
        "P. Narayanan received Padma Vibhushan 2026 in the field of Literature and education. He is from Kerala.",
    },
    {
      id: "aw-16",
      q: "P. Narayanan, Padma Vibhushan 2026 awardee, belongs to which state?",
      options: ["Uttar Pradesh","Kerala","Tamil Nadu","Maharashtra"],
      answer: 1,
      solution:
        "P. Narayanan (Literature and education) is from Kerala. The other Kerala awardees are K. T. Thomas and V. S. Achuthanandan.",
    },
    {
      id: "aw-17",
      q: "Which former Kerala Chief Minister was awarded Padma Vibhushan 2026 posthumously?",
      options: ["K. Karunakaran","Oommen Chandy","A. K. Antony","V. S. Achuthanandan"],
      answer: 3,
      solution:
        "V. S. Achuthanandan received Padma Vibhushan 2026 posthumously in the field of Public affairs. He was from Kerala.",
    },
    {
      id: "aw-18",
      q: "How many of the five Padma Vibhushan 2026 awardees are from Kerala?",
      options: ["Four","Two","Three","One"],
      answer: 2,
      solution:
        "Three of the five Padma Vibhushan 2026 awardees are from Kerala: K. T. Thomas (Public affairs), P. Narayanan (Literature and education) and V. S. Achuthanandan (Public affairs, posthumous).",
    },
    {
      id: "aw-19",
      q: "How many of the five Padma Vibhushan 2026 awardees were honoured posthumously?",
      options: ["Two","None","One","Three"],
      answer: 0,
      solution:
        "Two Padma Vibhushan 2026 awards were posthumous: Dharmendra (Art, Maharashtra) and V. S. Achuthanandan (Public affairs, Kerala).",
    },
    {
      id: "aw-20",
      q: "Which Padma Vibhushan 2026 awardee–field pair is correctly matched?",
      options: ["P. Narayanan – Public affairs","K. T. Thomas – Literature and education","N. Rajam – Art","Dharmendra – Sports"],
      answer: 2,
      solution:
        "N. Rajam (violin) received Padma Vibhushan 2026 in Art. The correct pairs are: Dharmendra – Art; N. Rajam – Art; K. T. Thomas – Public affairs; P. Narayanan – Literature and education; V. S. Achuthanandan – Public affairs.",
    },
    {
      id: "aw-21",
      q: "Who among the following was NOT a Padma Vibhushan 2026 awardee?",
      options: ["N. Rajam","Uday Kotak","K. T. Thomas","Dharmendra"],
      answer: 1,
      solution:
        "Uday Kotak received Padma Bhushan 2026 (not Padma Vibhushan) for trade and industry. Dharmendra, N. Rajam and K. T. Thomas were among the five Padma Vibhushan 2026 awardees.",
    },
    {
      id: "aw-22",
      q: "Uday Kotak was awarded Padma Bhushan 2026 in which field?",
      options: ["Sports","Public affairs","Art","Trade and industry"],
      answer: 3,
      solution:
        "Uday Kotak received Padma Bhushan 2026 for trade and industry. He was among the big names in the Padma Bhushan list.",
    },
    {
      id: "aw-23",
      q: "Alka Yagnik and Mammootty received Padma Bhushan 2026 in which field?",
      options: ["Art","Public affairs","Literature and education","Trade and industry"],
      answer: 0,
      solution:
        "Both Alka Yagnik and Mammootty received Padma Bhushan 2026 in the field of Art. Other big Padma Bhushan names include Uday Kotak (trade and industry), Piyush Pandey (art, posthumous), Shibu Soren and V. K. Malhotra (public affairs) and Vijay Amritraj (sports – tennis).",
    },
    {
      id: "aw-24",
      q: "Piyush Pandey was posthumously awarded Padma Bhushan 2026 in which field?",
      options: ["Sports","Art","Trade and industry","Public affairs"],
      answer: 1,
      solution:
        "Piyush Pandey received Padma Bhushan 2026 posthumously in the field of Art. Alka Yagnik and Mammootty also received Padma Bhushan 2026 in Art.",
    },
    {
      id: "aw-25",
      q: "Shibu Soren was awarded Padma Bhushan 2026 in which field?",
      options: ["Public affairs","Trade and industry","Art","Sports"],
      answer: 0,
      solution:
        "Shibu Soren received Padma Bhushan 2026 in Public affairs. V. K. Malhotra also received Padma Bhushan 2026 in Public affairs (posthumously).",
    },
    {
      id: "aw-26",
      q: "Which Padma Bhushan 2026 awardee was honoured posthumously in Public affairs?",
      options: ["V. K. Malhotra","Piyush Pandey","Shibu Soren","Uday Kotak"],
      answer: 0,
      solution:
        "V. K. Malhotra received Padma Bhushan 2026 posthumously in Public affairs. Piyush Pandey was the other posthumous Padma Bhushan awardee, in Art.",
    },
    {
      id: "aw-27",
      q: "Vijay Amritraj received Padma Bhushan 2026 in which field?",
      options: ["Public affairs","Sports (tennis)","Literature and education","Art"],
      answer: 1,
      solution:
        "Vijay Amritraj received Padma Bhushan 2026 in Sports (tennis). Padma Shri 2026 in sports went to Rohit Sharma, Harmanpreet Kaur and Savita Punia.",
    },
    {
      id: "aw-28",
      q: "Who among the following received Padma Bhushan 2026 in the field of sports?",
      options: ["Alka Yagnik","Uday Kotak","Shibu Soren","Vijay Amritraj"],
      answer: 3,
      solution:
        "Vijay Amritraj received Padma Bhushan 2026 for sports (tennis). Uday Kotak (trade and industry), Alka Yagnik (art) and Shibu Soren (public affairs) were honoured in other fields.",
    },
    {
      id: "aw-29",
      q: "Which Indian cricketer received Padma Shri 2026 in sports?",
      options: ["Rohit Sharma","Ravindra Jadeja","Virat Kohli","Jasprit Bumrah"],
      answer: 0,
      solution:
        "Rohit Sharma received Padma Shri 2026 in sports. The other Padma Shri 2026 sports awardees were Harmanpreet Kaur and Savita Punia.",
    },
    {
      id: "aw-30",
      q: "Which Indian women's cricket team captain received Padma Shri 2026?",
      options: ["Mithali Raj","Harmanpreet Kaur","Jemimah Rodrigues","Smriti Mandhana"],
      answer: 1,
      solution:
        "Harmanpreet Kaur was awarded Padma Shri 2026 in sports. Rohit Sharma and Savita Punia were the other sports awardees in Padma Shri 2026.",
    },
    {
      id: "aw-31",
      q: "Which Indian women's hockey goalkeeper was awarded Padma Shri 2026?",
      options: ["Rani Rampal","Savita Punia","Deepika","Vandana Katariya"],
      answer: 1,
      solution:
        "Savita Punia, the Indian hockey goalkeeper, received Padma Shri 2026 in sports along with Rohit Sharma and Harmanpreet Kaur.",
    },
    {
      id: "aw-32",
      q: "Who among the following did NOT receive Padma Shri 2026 in sports?",
      options: ["Savita Punia","Vijay Amritraj","Rohit Sharma","Harmanpreet Kaur"],
      answer: 1,
      solution:
        "Vijay Amritraj received Padma Bhushan 2026 in sports (tennis), not Padma Shri. The Padma Shri 2026 sports awardees were Rohit Sharma, Harmanpreet Kaur and Savita Punia.",
    },
    {
      id: "aw-33",
      q: "Who won the Nobel Peace Prize 2026?",
      options: ["Navi Pillay","Anne Carson","Michael Woodford","Francis Halzen"],
      answer: 0,
      solution:
        "Navi Pillay of South Africa won the Nobel Peace Prize 2026 for peace and international law. The Peace Prize is announced in Oslo, Norway.",
    },
    {
      id: "aw-34",
      q: "Navi Pillay, the Nobel Peace Prize 2026 winner, belongs to which country?",
      options: ["Sweden","South Africa","Canada","Norway"],
      answer: 1,
      solution:
        "Navi Pillay is from South Africa. She won the Nobel Peace Prize 2026 for peace and international law.",
    },
    {
      id: "aw-35",
      q: "Navi Pillay won the Nobel Peace Prize 2026 for which contribution?",
      options: ["Theory of economic stabilisation","Peace and international law","Asymmetric organic synthesis","Optogenetics"],
      answer: 1,
      solution:
        "Navi Pillay (South Africa) won the Nobel Peace Prize 2026 for peace and international law. The other Nobel Prizes 2026 were: Literature – Anne Carson; Physics – Francis Halzen; Chemistry – Henri Kagan and Kenso Soai; Medicine – Deisseroth, Hegemann and Nagel; Economics – Robert Hall and Michael Woodford.",
    },
    {
      id: "aw-36",
      q: "Who won the Nobel Prize in Literature 2026?",
      options: ["R. Vairamuthu","Navi Pillay","Anne Carson","Yang Shuang-zi"],
      answer: 2,
      solution:
        "Anne Carson of Canada won the Nobel Prize in Literature 2026 for bold writing in new forms.",
    },
    {
      id: "aw-37",
      q: "Anne Carson, the Nobel Literature 2026 winner, belongs to which country?",
      options: ["United Kingdom","South Africa","Canada","United States"],
      answer: 2,
      solution:
        "Anne Carson is from Canada. She won the Nobel Prize in Literature 2026 for bold writing in new forms.",
    },
    {
      id: "aw-38",
      q: "Anne Carson won the Nobel Prize in Literature 2026 for which reason?",
      options: ["Theory of economic stabilisation","Asymmetric organic synthesis","Peace and international law","Bold writing in new forms"],
      answer: 3,
      solution:
        "Anne Carson (Canada) won the Nobel Prize in Literature 2026 for bold writing in new forms.",
    },
    {
      id: "aw-39",
      q: "Who won the Nobel Prize in Physics 2026?",
      options: ["Henri Kagan","Kenso Soai","Robert Hall","Francis Halzen"],
      answer: 3,
      solution:
        "Francis Halzen won the Nobel Prize in Physics 2026 for IceCube and neutrinos from space.",
    },
    {
      id: "aw-40",
      q: "Francis Halzen, the Nobel Physics 2026 winner, was honoured for his work related to which experiment and particles?",
      options: ["Optogenetics and light-sensitive cells","Asymmetric organic synthesis","IceCube and neutrinos from space","Economic stabilisation"],
      answer: 2,
      solution:
        "Francis Halzen won the Nobel Prize in Physics 2026 for IceCube and neutrinos from space. Neutrinos are tiny subatomic particles, and IceCube is a neutrino observatory.",
    },
    {
      id: "aw-41",
      q: "Who won the Nobel Prize in Chemistry 2026?",
      options: ["Robert Hall and Michael Woodford","Deisseroth, Hegemann and Nagel","Francis Halzen and Anne Carson","Henri Kagan and Kenso Soai"],
      answer: 3,
      solution:
        "Henri Kagan and Kenso Soai won the Nobel Prize in Chemistry 2026 for asymmetric organic synthesis.",
    },
    {
      id: "aw-42",
      q: "The Nobel Prize in Chemistry 2026 was awarded for which contribution?",
      options: ["Asymmetric organic synthesis","Optogenetics","IceCube and neutrinos","Theory of economic stabilisation"],
      answer: 0,
      solution:
        "Henri Kagan and Kenso Soai won the Nobel Prize in Chemistry 2026 for asymmetric organic synthesis.",
    },
    {
      id: "aw-43",
      q: "Who won the Nobel Prize in Physiology or Medicine 2026?",
      options: ["Francis Halzen","Henri Kagan and Kenso Soai","Deisseroth, Hegemann and Nagel","Robert Hall and Michael Woodford"],
      answer: 2,
      solution:
        "Deisseroth, Hegemann and Nagel won the Nobel Prize in Medicine 2026 for optogenetics — controlling cells with light.",
    },
    {
      id: "aw-44",
      q: "The Nobel Prize in Medicine 2026 was awarded for which technique?",
      options: ["Optogenetics","Asymmetric organic synthesis","Economic stabilisation","Neutrino detection"],
      answer: 0,
      solution:
        "Deisseroth, Hegemann and Nagel won the Nobel Medicine Prize 2026 for optogenetics, which means controlling cells with light.",
    },
    {
      id: "aw-45",
      q: "What does 'optogenetics', the subject of the 2026 Nobel Prize in Medicine, involve?",
      options: ["Controlling cells with light","Studying neutrinos from space","Editing genes with chemicals","Stabilising national economies"],
      answer: 0,
      solution:
        "Optogenetics means controlling cells with light. Deisseroth, Hegemann and Nagel won the Nobel Prize in Medicine 2026 for it.",
    },
    {
      id: "aw-46",
      q: "Who won the Nobel Prize in Economic Sciences 2026?",
      options: ["Deisseroth and Nagel","Robert Hall and Michael Woodford","Henri Kagan and Kenso Soai","Anne Carson and Navi Pillay"],
      answer: 1,
      solution:
        "Robert Hall and Michael Woodford won the Nobel Prize in Economics 2026 for the theory of economic stabilisation.",
    },
    {
      id: "aw-47",
      q: "The Nobel Prize in Economics 2026 was awarded for which contribution?",
      options: ["Theory of economic stabilisation","Peace and international law","IceCube and neutrinos from space","Bold writing in new forms"],
      answer: 0,
      solution:
        "Robert Hall and Michael Woodford won the Nobel Economics Prize 2026 for the theory of economic stabilisation.",
    },
    {
      id: "aw-48",
      q: "In which city is the Nobel Peace Prize announced?",
      options: ["Copenhagen, Denmark","Geneva, Switzerland","Stockholm, Sweden","Oslo, Norway"],
      answer: 3,
      solution:
        "The Nobel Peace Prize is announced in Oslo (Norway). All the other Nobel Prizes are announced in Stockholm (Sweden).",
    },
    {
      id: "aw-49",
      q: "All Nobel Prizes other than the Peace Prize are announced in which city?",
      options: ["Rome, Italy","Stockholm, Sweden","Paris, France","Oslo, Norway"],
      answer: 1,
      solution:
        "All Nobel Prizes other than the Peace Prize are announced in Stockholm (Sweden). The Nobel Peace Prize is announced in Oslo (Norway).",
    },
    {
      id: "aw-50",
      q: "Who received the 60th Jnanpith Award (for 2025)?",
      options: ["R. Vairamuthu","M. John Harrison","Yang Shuang-zi","Anant Nag"],
      answer: 0,
      solution:
        "R. Vairamuthu received the 60th Jnanpith Award (for 2025). Jnanpith is given for literature; Dadasaheb Phalke is given for cinema.",
    },
    {
      id: "aw-51",
      q: "R. Vairamuthu, the 60th Jnanpith awardee, writes in which language?",
      options: ["Malayalam","Hindi","Tamil","Kannada"],
      answer: 2,
      solution:
        "R. Vairamuthu is a Tamil writer. He received the 60th Jnanpith Award (for 2025).",
    },
    {
      id: "aw-52",
      q: "Who received the Dadasaheb Phalke Award (for 2024)?",
      options: ["Anant Nag","R. Vairamuthu","M. John Harrison","Piyush Pandey"],
      answer: 0,
      solution:
        "Anant Nag received the Dadasaheb Phalke Award (for 2024). The Dadasaheb Phalke Award is given for cinema, while the Jnanpith Award is given for literature.",
    },
    {
      id: "aw-53",
      q: "Who won the Booker Prize 2026?",
      options: ["Yang Shuang-zi for Taiwan Travelogue","M. John Harrison for The End of Everything","Anant Nag for cinema","R. Vairamuthu for Tamil prose"],
      answer: 1,
      solution:
        "M. John Harrison won the Booker Prize 2026 for The End of Everything. The International Booker Prize 2026 went to Yang Shuang-zi for Taiwan Travelogue.",
    },
    {
      id: "aw-54",
      q: "Which book won the International Booker Prize 2026?",
      options: ["Taiwan Travelogue","The End of Everything","One Battle After Another","Bold Forms"],
      answer: 0,
      solution:
        "Yang Shuang-zi won the International Booker Prize 2026 for Taiwan Travelogue. The Booker Prize 2026 went to M. John Harrison for The End of Everything.",
    },
    {
      id: "aw-55",
      q: "Which film won the Oscar 2026 for Best Picture?",
      options: ["Optogenetics","Taiwan Travelogue","One Battle After Another","The End of Everything"],
      answer: 2,
      solution:
        "One Battle After Another won the Oscar 2026 for Best Picture. Oscar is the popular name for the Academy Awards of cinema.",
    },
    {
      id: "aw-56",
      q: "Who received the Khel Ratna Award 2025?",
      options: ["Harmanpreet Kaur","Rohit Sharma","It was not given to anyone","Savita Punia"],
      answer: 2,
      solution:
        "The Khel Ratna Award 2025 was not given to anyone. Note that Rohit Sharma, Harmanpreet Kaur and Savita Punia received Padma Shri 2026 in sports.",
    },
    {
      id: "aw-57",
      q: "Bharat Ratna was started in which year?",
      options: ["1950","1962","1947","1954"],
      answer: 3,
      solution:
        "Bharat Ratna was started in 1954. It is the highest civilian award of India, followed by Padma Vibhushan, Padma Bhushan and Padma Shri.",
    },
    {
      id: "aw-58",
      q: "Who was the first Indian to win a Nobel Prize, and in which year and field?",
      options: ["Mother Teresa – 1979, Peace","Rabindranath Tagore – 1913, Literature","C. V. Raman – 1930, Physics","Kailash Satyarthi – 2014, Peace"],
      answer: 1,
      solution:
        "The first Indian Nobel winner was Rabindranath Tagore in 1913 in Literature. Later Indian Nobel laureates include C. V. Raman (Physics, 1930), Mother Teresa (Peace, 1979) and Kailash Satyarthi (Peace, 2014).",
    },
    {
      id: "aw-59",
      q: "C. V. Raman won the Nobel Prize in which year and field?",
      options: ["1930, Physics","1979, Peace","2014, Peace","1913, Literature"],
      answer: 0,
      solution:
        "C. V. Raman won the Nobel Prize in 1930 in Physics (for the Raman Effect). National Science Day is observed on 28 February to mark the discovery of the Raman Effect.",
    },
    {
      id: "aw-60",
      q: "Mother Teresa won the Nobel Peace Prize in which year?",
      options: ["2014","1913","1930","1979"],
      answer: 3,
      solution:
        "Mother Teresa won the Nobel Peace Prize in 1979. Kailash Satyarthi won the Nobel Peace Prize in 2014.",
    },
    {
      id: "aw-61",
      q: "Kailash Satyarthi won the Nobel Peace Prize in which year?",
      options: ["2014","1979","2019","2009"],
      answer: 0,
      solution:
        "Kailash Satyarthi won the Nobel Peace Prize in 2014. Mother Teresa won the Nobel Peace Prize in 1979.",
    },
    {
      id: "aw-62",
      q: "Which pair correctly matches the award with its field?",
      options: ["Jnanpith – Literature; Dadasaheb Phalke – Cinema","Jnanpith – Science; Dadasaheb Phalke – Sports","Jnanpith – Cinema; Dadasaheb Phalke – Literature","Jnanpith – Peace; Dadasaheb Phalke – Art"],
      answer: 0,
      solution:
        "Jnanpith is given for literature and Dadasaheb Phalke for cinema. In 2026, the 60th Jnanpith (for 2025) went to R. Vairamuthu and the Dadasaheb Phalke Award (for 2024) went to Anant Nag.",
    },
  ],
};
