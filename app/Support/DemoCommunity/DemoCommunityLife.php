<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Support\DemoCommunity;

/**
 * What the people of the demo community do together: events, groups, posts,
 * polls, ideas, organisations and messages. 🔴 All of it is invented; the
 * rules in {@see DemoCommunityPeople} apply here too.
 *
 * People are named by their key in DemoCommunityPeople::members(). Days are
 * counted from the day the command runs.
 */
final class DemoCommunityLife
{
    private const HALL = DemoCommunityPeople::TOWN . ' Community Hall';

    /** @return array<string, string> slug => name */
    public static function eventCategories(): array
    {
        return ['event-social' => 'Social', 'event-workshop' => 'Workshop', 'event-outdoors' => 'Outdoors', 'event-wellbeing' => 'Wellbeing', 'event-practical' => 'Practical help'];
    }

    /**
     * [title, description, weekday, weeks, start, minutes, place, organiser, category, places, going, group, online].
     * Week 0 is the next such weekday after today, 1 the week after; -1 is the last one before today.
     *
     * @return list<array{0: string, 1: string, 2: string, 3: list<int>, 4: string, 5: int, 6: string, 7: string, 8: string, 9: int|null, 10: int, 11: string|null, 12: bool}>
     */
    public static function events(): array
    {
        return [
            ['Tuesday coffee morning', 'Drop in any time. Come for a chat, bring something to mend, or just sit with a paper. New members are always welcome and somebody will come over to say hello.', 'Tuesday', [-3, -2, -1, 0, 1, 2], '10:30', 90, self::HALL, 'bernadette', 'event-social', null, 17, null, false],
            ['Saturday repair café', 'Bring it broken, take it home working. We have people for bicycles, clothes, clocks, small furniture and anything with a plug. We will show you how it is done while we do it.', 'Saturday', [-6, -2, 2], '10:00', 180, self::HALL, 'callum', 'event-practical', 40, 19, 'repair', false],
            ['Sunday walk by the canal', 'Three flat miles at an easy pace, with a bench every half mile and a café at the end. Dogs welcome. Meet at the lock.', 'Sunday', [-4, -2, 0, 2], '11:00', 120, 'Canal Basin, Canal Row', 'rhiannon', 'event-outdoors', 25, 12, 'walkers', false],
            ['Chair yoga', 'Gentle, seated movement for stiff shoulders and busy heads. Wear something comfortable. No experience needed.', 'Monday', [-1, 0, 1], '11:00', 60, self::HALL, 'sunita', 'event-wellbeing', 20, 11, null, false],
            ['Monthly social and quiz', 'Good company, a shared supper and a quiz that is only partly fair. Bring a plate of something if you can. If you cannot, come anyway.', 'Friday', [-3, 1], '19:00', 150, self::HALL, 'owen', 'event-social', 60, 24, null, false],
            ['New members’ evening', 'New to the timebank? Come and find out how it works, meet a few people and arrange your first exchange before you go home.', 'Wednesday', [-5, 1], '18:30', 75, self::HALL, 'bernadette', 'event-social', 20, 9, null, false],
            ['Bread baking workshop', 'Make a loaf by hand from start to finish and take it home warm. Ingredients are provided. Eight places, so please only book if you can come.', 'Saturday', [1], '13:30', 150, 'The kitchen, ' . self::HALL, 'bronwen', 'event-workshop', 8, 8, null, false],
            ['Phone and tablet drop-in', 'Bring your phone, tablet or laptop and your questions. No question is too small, and we have heard all of them before.', 'Thursday', [-2, 0, 2], '14:00', 120, 'The Old Library, Old Town', 'priya', 'event-practical', 15, 8, 'digital', false],
            ['Allotment work morning', 'Many hands, one very overgrown plot. Tools and tea provided. Please wear sturdy shoes.', 'Saturday', [-4, 0], '09:30', 150, 'Nether End allotments', 'graham', 'event-outdoors', 16, 9, 'gardeners', false],
            ['Book swap', 'Take one, leave one. Tea and biscuits, and strong opinions about endings.', 'Wednesday', [-1, 3], '14:00', 90, 'The Old Library, Old Town', 'beverley', 'event-social', null, 10, 'readers', false],
            ['Online: how time credits work', 'A half-hour introduction by video, with time for questions. Good for anyone thinking of joining, or anyone who has joined and would like a reminder.', 'Wednesday', [0], '19:00', 45, 'Online', 'philippa', 'event-workshop', 50, 7, null, true],
            ['Cook together: a curry for twenty', 'We chop, we stir, we eat. Harpreet leads and everyone helps. Vegetarian, and as mild as you like.', 'Friday', [3], '17:30', 180, 'The kitchen, ' . self::HALL, 'harpreet', 'event-workshop', 20, 14, null, false],
        ];
    }

    /** @return array<string, array{0: string, 1: string, 2: string}> slug => [name, description, colour] */
    public static function groupTypes(): array
    {
        return [
            'interest-group' => ['Interest group', 'People who enjoy the same thing', '#15803d'],
            'practical-help' => ['Practical help', 'Getting jobs done together', '#0f766e'],
            'learning-circle' => ['Learning circle', 'Teaching each other', '#1d4ed8'],
        ];
    }

    /**
     * key => [name, type, private, owner, days since it began, place, about, members, asked to join, featured,
     *         announcement [title, text] or null, discussions [author, days ago, title, text, replies [who, text]]].
     *
     * @return array<string, array{0: string, 1: string, 2: bool, 3: string, 4: int, 5: string, 6: string, 7: list<string>, 8: list<string>, 9: bool, 10: array{0: string, 1: string}|null, 11: list<array{0: string, 1: int, 2: string, 3: string, 4: list<array{0: string, 1: string}>}>}>
     */
    public static function groups(): array
    {
        return [
            'gardeners' => [DemoCommunityPeople::TOWN . ' Gardeners', 'interest-group', false, 'desmond', 330, 'Nether End allotments', 'Swap cuttings, borrow tools and get a straight answer about slugs. Window boxes count.', ['harpreet', 'graham', 'nerys', 'winifred', 'maureen', 'arthur', 'rosalind', 'linda', 'stuart', 'sunita', 'philippa'], [], true, ['Tool shed rota', 'If you borrow something from the shed, please write it in the book by the door. The good spade has been on holiday long enough.'], [
                ['nerys', 14, 'What will grow in deep shade?', 'My front step gets about an hour of sun. I would like something green that does not sulk.', [['desmond', 'Ferns. They will thank you for it.'], ['winifred', 'Ivy if you are brave. Ferns if you are sensible.'], ['nerys', 'Ferns it is. Thank you both.']]],
                ['graham', 41, 'Spare compost', 'There is a heap by plot fourteen that is ready to use. Bring your own bags.', [['harpreet', 'I will take two bags for the raised beds, please.'], ['graham', 'Take four. It is a big heap.']]],
            ]],
            'repair' => ['Repair Café', 'practical-help', false, 'callum', 310, self::HALL, 'The people who run the repair café. We plan who is on which table, share tips and argue about glue.', ['tomasz', 'ronald', 'graham', 'gareth', 'maureen', 'marcus', 'stuart', 'rosalind', 'priya', 'delroy'], [], true, ['Next repair café', 'We need two more people on the welcome table. No tools required, just a pen and a smile.'], [
                ['ronald', 20, 'Box of old radio parts', 'I have a box of valves, knobs and dials that need a good home. Free to anyone who will use them.', [['gareth', 'Yes please. I have a shelf waiting.'], ['ronald', 'I will bring it on Saturday.']]],
                ['callum', 33, 'What should we do about toasters?', 'We are getting a lot of toasters and most cannot be opened. Should we stop taking them?', [['tomasz', 'Have a look first, then say no kindly.'], ['graham', 'Agreed. One in five is only crumbs.'], ['callum', 'Crumb check first, then. I will make a sign.']]],
            ]],
            'walkers' => ['Sunday Walkers', 'interest-group', false, 'rhiannon', 300, 'Canal Basin', 'Flat walks, good company and a café at the end. Every other Sunday, whatever the weather is doing.', ['linda', 'kathleen', 'adaeze', 'pauline', 'gillian', 'eilidh', 'yusuf', 'rosalind', 'meiling', 'imran', 'bernadette'], [], true, null, [
                ['kathleen', 9, 'Is the lock path open again?', 'I would rather not do the steps if I can help it.', [['rhiannon', 'It is open and they have resurfaced it. No steps at all.'], ['kathleen', 'Then I will bring the flask.']]],
            ]],
            'digital' => ['Digital Helpers', 'practical-help', false, 'priya', 240, 'The Old Library', 'For people who help with phones and computers, and people who would like to learn. We meet at the Thursday drop-in.', ['marcus', 'janice', 'winifred', 'desmond', 'delroy', 'noor', 'linda'], [], false, null, [
                ['janice', 25, 'How do you make the writing bigger?', 'On the phone, not on paper. On paper I just press harder.', [['priya', 'Settings, then Display, then Text size. Slide it until you are happy.'], ['janice', 'I can see! Thank you.']]],
            ]],
            'readers' => ['Readers and Book Swap', 'interest-group', false, 'beverley', 220, 'The Old Library', 'We read, we swap and we disagree nicely. You do not have to finish the book.', ['owen', 'gillian', 'winifred', 'hector', 'janice', 'arthur', 'fatima', 'rosalind', 'zofia'], [], false, null, [
                ['owen', 17, 'Something funny next?', 'We have had two sad ones in a row. I vote for something that will make us laugh.', [['gillian', 'Seconded.'], ['arthur', 'Thirded, if there is a train in it.'], ['beverley', 'I will see what I can find with jokes and a train.']]],
            ]],
            'languages' => ['Language Table', 'learning-circle', false, 'fatima', 200, 'The Boathouse Café', 'One table, several languages. Practise French, Spanish, Polish, Welsh, Arabic or English with people who will not laugh at you.', ['hector', 'zofia', 'nerys', 'meiling', 'priya', 'yusuf', 'rosalind', 'noor', 'marcus', 'eilidh'], [], false, null, [
                ['noor', 8, 'A word I like', 'I learned “drizzle” this week. What is your favourite word in a language you are learning?', [['rosalind', '“Popty”. It means oven, and it is a joy to say.'], ['hector', '“Sobremesa”: staying at the table to talk after the meal is over.'], ['nerys', 'Da iawn, Rosalind!']]],
            ]],
            'craft' => ['Knit, Stitch and Natter', 'interest-group', false, 'maureen', 190, self::HALL, 'Bring whatever you are making, or start something new. We have spare needles and plenty of wool.', ['janice', 'kathleen', 'bernadette', 'pauline', 'leila', 'folasade', 'sunita'], [], false, null, [
                ['pauline', 10, 'I have dropped a stitch', 'It was four rows ago. Do I have to go back?', [['maureen', 'No. Bring it on Tuesday and I will show you a trick with a crochet hook.']]],
            ]],
            'welcome' => ['Welcome Team', 'practical-help', true, 'bernadette', 280, self::HALL, 'We meet new members, show them around and help them arrange a first exchange.', ['philippa', 'kathleen', 'rosalind', 'yusuf', 'gillian'], ['noor'], false, null, [
                ['bernadette', 6, 'Two people to welcome this week', 'Could two of you be free at the next coffee morning to sit with our newest members?', [['rosalind', 'I can.'], ['kathleen', 'Me too. I will bring the big teapot.']]],
            ]],
        ];
    }

    /**
     * [author, days ago, time, text, likes, comments [who, text], notice from the timebank].
     *
     * @return list<array{0: string, 1: int, 2: string, 3: string, 4: int, 5: list<array{0: string, 1: string}>, 6?: bool}>
     */
    public static function posts(): array
    {
        return [
            ['bernadette', 1, '09:15', 'Good morning, everyone. If you are new here, come and say hello at the Tuesday coffee morning. There is always a spare chair and there is usually cake.', 14, [['pauline', 'I will be there. I can bring shortbread.'], ['bernadette', 'You are a star.']]],
            ['rosalind', 1, '17:40', 'First chair yoga done. I went in creaking and I came out about an inch taller. Thank you, Sunita!', 11, [['sunita', 'It was a pleasure. Come to the Monday class if you enjoyed it.'], ['gillian', 'I told you so!']]],
            ['harpreet', 3, '20:05', 'Noor came round to cook last night and taught me to make her flatbread. My own recipe has been retired.', 16, [['noor', 'Your curry is safe. For now.'], ['priya', 'When is the next cookery evening? I am hungry already.']]],
            ['linda', 4, '08:20', 'Three dogs on the canal path this morning and all three found the same puddle.', 18, [['arthur', 'Biscuit slept until teatime.'], ['rhiannon', 'I saw the paw prints. Impressive.']]],
            ['leila', 5, '19:10', 'Fourth floor, no lift, one plan chest. Patrick deserves a medal.', 13, [['patrick', 'I will settle for a sit down.']]],
            ['kwame', 6, '18:30', 'The band is looking for somewhere to practise on a weekday evening. We are quieter than you would think. Any ideas?', 7, [['bernadette', 'The hall is free after eight on Wednesdays.'], ['owen', 'How much quieter?'], ['kwame', 'A bit.']]],
            ['winifred', 7, '11:25', 'I made a video call to my sister for the first time. We talked for an hour, and most of it was about how strange it was to see each other. Thank you, Priya.', 22, [['priya', 'You did all the hard work!'], ['marcus', 'Next stop: group calls.']]],
            ['callum', 8, '16:45', 'Tally from the last repair café: fourteen things in, eleven fixed, two waiting for parts and one toaster given a respectful farewell.', 19, [['ronald', 'It was a good toaster.'], ['graham', 'It was not.']]],
            ['nerys', 11, '15:05', 'The pond is clear and the frog has come back. Desmond, you are welcome any time.', 12, [['desmond', 'Tell the frog I will be back in a month.']]],
            ['delroy', 13, '12:50', 'A question for the wise: what gets gloss paint out of a jumper? It is my wife’s jumper. She does not know yet.', 15, [['maureen', 'White spirit, then washing-up liquid, then confess.'], ['kathleen', 'I would start with the confessing.']]],
            ['rhiannon', 15, '17:15', 'Eleven of us on the last Sunday walk and only one wrong turn. The café had run out of scones by the time we left. Sorry, café.', 17, [['yusuf', 'I regret nothing.']]],
            ['pauline', 16, '14:35', 'Hello! I joined after coming along to the coffee morning. I iron, I listen and I make shortbread. Looking forward to meeting more of you.', 24, [['bernadette', 'Welcome, Pauline. We are very glad you came back.'], ['kathleen', 'Did somebody say shortbread?'], ['rosalind', 'Welcome! Come and find me on Tuesday.']]],
            ['zofia', 18, '19:30', 'Small news: I start my new job on Monday. A while ago I had stopped applying. Thank you to Imran for the interview practice and to Gillian for the letter.', 31, [['imran', 'You did this. I only asked awkward questions.'], ['gillian', 'Wonderful news. Bring pierogi so that we can celebrate.'], ['zofia', 'Already in the freezer.']]],
            ['bernadette', 20, '10:00', 'How it works, in one breath: give an hour, get an hour. Every hour is worth the same, whether you are mending a clock or walking a dog. If you are not sure where to start, send me a message and I will find you a first exchange.', 20, [['meiling', 'I still think of this whenever I put a price on things at work.']], true],
            ['graham', 21, '13:10', 'I have more beetroot than any one person needs. There is a bag by the gate at allotment fourteen. Please take some before I start putting it in cakes.', 14, [['bronwen', 'Put it in cakes. Then bring me the cakes.']]],
            ['philippa', 24, '16:00', 'The hall is booked, the insurance is renewed and the accounts balance. You may all go back to enjoying yourselves.', 16, [['meiling', 'I checked. They do balance.']]],
            ['sunita', 27, '12:15', 'Chair yoga has outgrown the small room, so we have moved to the main hall. Same day, same time, more elbow room.', 13, []],
            ['eilidh', 30, '18:55', 'My photographs from the monthly social are up on the hall noticeboard. If you would rather not be in one, tell me and I will take it down, no questions asked.', 11, [['meiling', 'Please leave mine up. I was winning.']]],
            ['hector', 34, '16:20', 'I beat Arthur at chess. I will not be taking questions at this time.', 27, [['arthur', 'Once.'], ['stuart', 'Teach me what you did.']]],
            ['bronwen', 43, '17:45', 'Winifred and I made eleven jars of chutney and we have agreed never to tell anyone what is in it.', 18, [['winifred', 'It is mostly good intentions.']]],
            ['owen', 48, '12:05', 'The quiz at the last social ended in a three-way tie, which we settled with paper aeroplanes. Congratulations to Meiling, who has hidden depths.', 15, []],
            ['imran', 62, '20:15', 'If you have an interview coming up, do not practise in front of a mirror. Practise in front of me. I am much less encouraging.', 12, [['zofia', 'This is true.']]],
            ['tomasz', 70, '19:40', 'Friendly reminder: measure twice, cut once. I say this today as a man who measured once.', 21, [['delroy', 'How short?'], ['tomasz', 'Short enough to be a different shelf.']]],
            ['beverley', 80, '11:00', 'The book swap shelf is back by the door. We have nine copies of the same thriller, so somebody around here has a favourite.', 9, []],
        ];
    }

    /**
     * [question, more about it, category, ranked, author, days ago, days until it closes (below zero: closed),
     *  options label => votes, or for a ranked poll label => how popular it is].
     *
     * @return list<array{0: string, 1: string, 2: string, 3: bool, 4: string, 5: int, 6: int, 7: array<string, int>}>
     */
    public static function polls(): array
    {
        return [
            ['Should the repair café move to the main hall?', 'It is a little tight in the back room, but the main hall costs more to heat.', 'Repair café', false, 'callum', 95, -81, ['Yes, move it' => 17, 'No, stay put' => 2, 'I do not mind' => 6]],
            ['Where should our next day out be?', 'We go by train or minibus and share the cost. Everyone who wants to come can come.', 'Days out', false, 'bernadette', 60, -46, ['The coast' => 14, 'A walled garden' => 9, 'The railway museum' => 7, 'A boat on the canal' => 5]],
            ['Put these workshop ideas in order', 'We can run one a month. Put your favourite at the top.', 'Workshops', true, 'bernadette', 6, 15, ['First aid basics' => 4, 'Mending and darning' => 3, 'Taking better photographs' => 2, 'Reading a map' => 1]],
            ['Which evening suits you best for the monthly social?', 'Friday is what we have now. We can change it if another evening would suit more people.', 'Events', false, 'bernadette', 4, 10, ['Thursday' => 6, 'Friday' => 9, 'Saturday' => 4]],
            ['What shall we have at the next shared lunch?', 'I am doing the shopping, so choose something I can carry.', 'Food and drink', false, 'rosalind', 2, 12, ['Soup and fresh bread' => 7, 'Curry and rice' => 8, 'Jacket potatoes' => 3, 'Quiche and salads' => 2]],
        ];
    }

    /** @return array<string, array{0: string, 1: string}> slug => [name, colour] */
    public static function ideaCategories(): array
    {
        return ['places' => ['Places', '#0f766e'], 'getting-started' => ['Getting started', '#1d4ed8'], 'green-spaces' => ['Green spaces', '#15803d']];
    }

    /**
     * [title, text, category, status, author, days ago, last day for ideas, last day to vote, prize, tags, views, featured,
     *  ideas [author, title, text, votes, status, comments [who, text]], what came of it or null].
     *
     * @return list<array{0: string, 1: string, 2: string, 3: string, 4: string, 5: int, 6: int, 7: int, 8: string|null, 9: list<string>, 10: int, 11: bool, 12: list<array{0: string, 1: string, 2: string, 3: int, 4: string, 5: list<array{0: string, 1: string}>}>, 13: string|null}>
     */
    public static function challenges(): array
    {
        return [
            ['Something useful for the hall garden', 'There is a patch of grass behind the hall that nobody uses. What would you put there?', 'green-spaces', 'closed', 'bernadette', 150, -120, -105, null, ['garden', 'hall'], 164, false, [
                ['harpreet', 'Raised beds at wheelchair height', 'Four beds with room to get between them, so that everyone can garden. We grow salad for the lunch club.', 19, 'winner', [['desmond', 'I can help to build these.'], ['graham', 'I have the compost.']]],
                ['hector', 'An outdoor chess set', 'Big pieces, a few benches and somewhere to argue about the rules.', 11, 'submitted', [['arthur', 'I am in favour, for reasons that will surprise nobody.']]],
                ['kathleen', 'Two benches and a rose', 'Somewhere quiet to sit. That is all.', 8, 'submitted', []],
            ], 'Four raised beds were built over two weekends by eleven members. The first salad was served at the lunch club and the beds now have their own rota.'],
            ['Make it easier for new members to get started', 'People join, look around and are not sure what to do next. What would have helped you in your first week?', 'getting-started', 'voting', 'bernadette', 34, -5, 9, null, ['welcome', 'new members'], 97, false, [
                ['pauline', 'A buddy for your first month', 'Somebody who has been a member for a while and will answer the questions you feel silly asking.', 12, 'submitted', [['kathleen', 'I would happily do this.'], ['rosalind', 'Count me in.']]],
                ['noor', 'A first exchange at the coffee morning', 'Arrange one small exchange before you go home. Then you have already started.', 9, 'submitted', []],
                ['gareth', 'A tool library sheet', 'One page that says who lends what. It is an easy first thing to ask for.', 5, 'submitted', [['callum', 'I can put this together from the repair café list.']]],
            ], null],
            ['How should we use the empty shop on Canal Row?', 'We have been offered the empty shop for six months. It has a big window, a small kitchen and no steps. Large ideas and small ones are both welcome.', 'places', 'open', 'philippa', 12, 14, 28, 'The winning idea gets a start-up budget of £200.', ['shop', 'canal row', 'six months'], 143, true, [
                ['callum', 'A repair café that is open every week', 'Once a month is not enough. With a bench of our own we could open every Saturday and keep the tools in one place.', 13, 'submitted', [['gareth', 'I would give up my garage for this.'], ['ronald', 'I will take the quiet corner.']]],
                ['leila', 'A window that changes every fortnight', 'Drawings, photographs, knitting, model railways: a different member fills the window each time.', 9, 'submitted', [['eilidh', 'Yes! I have a whole wall of photographs ready.']]],
                ['zofia', 'Soup and languages', 'A pot of soup, a big table and a different language each day of the week.', 10, 'submitted', [['fatima', 'The Language Table would move in tomorrow.']]],
                ['marcus', 'Somewhere to print a form', 'One computer, one printer and one patient person. You would be amazed how many people need this.', 7, 'submitted', []],
            ], null],
        ];
    }

    /**
     * key => [name, about, address name, owner, meets, days ago, status,
     *   roles [title, text, place, skills, days until it starts, applications [who, status, message], shifts [weekday, week, start, hours, people]],
     *   hours given [who, role number, hours, days ago, what, status], reviews [who, stars, text]].
     *
     * @return array<string, array{0: string, 1: string, 2: string, 3: string, 4: string|null, 5: int, 6: string, 7: list<array{0: string, 1: string, 2: string, 3: string, 4: int, 5: list<array{0: string, 1: string, 2: string}>, 6: list<array{0: string, 1: int, 2: string, 3: float, 4: int}>}>, 8: list<array{0: string, 1: int, 2: float, 3: int, 4: string, 5: string}>, 9: list<array{0: string, 1: int, 2: string}>}>
     */
    public static function organisations(): array
    {
        return [
            'hall' => [self::HALL, 'A hall, a kitchen and a garden, run by the people who use them. Home to the coffee morning, the repair café and a great deal of tea.', 'hall', 'philippa', 'Open every day except Sunday', 340, 'active', [
                ['Welcome desk at the coffee morning', 'Say hello, find people a chair and point them at the cake. Perfect if you like meeting people.', self::HALL, 'Friendly face', -200, [['kathleen', 'approved', 'I would love to. I am there every week anyway.'], ['rosalind', 'approved', 'Happy to help whenever I am free.'], ['pauline', 'pending', 'Could I try this? People were so kind to me on my first day.']], [['Tuesday', 0, '10:00', 2.0, 2], ['Tuesday', 1, '10:00', 2.0, 2]]],
                ['Front of house at the monthly social', 'Doors, coats, chairs and the raffle.', self::HALL, 'Organising', -90, [['beverley', 'approved', 'I will bring a list.'], ['stuart', 'approved', 'I can do chairs.']], [['Friday', 1, '18:00', 4.0, 4]]],
            ], [
                ['kathleen', 0, 2.0, 50, 'Welcome desk', 'approved'], ['kathleen', 0, 2.0, 36, 'Welcome desk', 'approved'], ['kathleen', 0, 2.0, 8, 'Welcome desk', 'pending'],
                ['rosalind', 0, 2.0, 43, 'Welcome desk', 'approved'], ['rosalind', 0, 2.0, 22, 'Welcome desk', 'approved'], ['beverley', 1, 4.0, 47, 'Set up, doors and clearing away', 'approved'], ['stuart', 1, 3.5, 47, 'Chairs and tables', 'approved'],
            ], [['maureen', 5, 'The warmest room in town, and I do not mean the radiators.'], ['imran', 5, 'Easy to book, spotless and always friendly.']]],
            'lunch' => ['Wednesday Lunch Club', 'A hot lunch and good company every Wednesday for anyone who would rather not eat alone. Pay what you can.', 'lunch', 'bronwen', 'Every Wednesday, 12 to 2', 300, 'active', [
                ['Kitchen helper', 'Peeling, chopping, stirring and washing up. We start at ten and we are done by three.', 'The kitchen, ' . self::HALL, 'Cooking', -150, [['harpreet', 'approved', 'Point me at the onions.'], ['noor', 'pending', 'I would like to help and to practise my English.']], [['Wednesday', 0, '10:00', 5.0, 3], ['Wednesday', 1, '10:00', 5.0, 3]]],
                ['Driver for lunch club guests', 'Collect two or three guests, bring them to lunch and take them home again.', DemoCommunityPeople::TOWN, 'Driving', -120, [['yusuf', 'approved', 'I know most of them already.']], []],
            ], [
                ['harpreet', 0, 5.0, 55, 'Curry for thirty', 'approved'], ['harpreet', 0, 5.0, 27, 'Soup and puddings', 'approved'], ['harpreet', 0, 5.0, 6, 'Pie day', 'pending'],
                ['yusuf', 1, 3.0, 55, 'Two trips each way', 'approved'], ['yusuf', 1, 3.0, 34, 'Two trips each way', 'approved'], ['yusuf', 1, 3.0, 13, 'Three guests, one walking frame', 'approved'],
            ], [['arthur', 5, 'Best lunch of the week and the company is better still.'], ['winifred', 5, 'I came for the soup and stayed for the gossip.']]],
            'library' => ['Friends of the Old Library', 'We keep the Old Library open, warm and full of books, and we take books to people who cannot come in.', 'library', 'gillian', 'First Monday of the month, 2 pm', 260, 'active', [
                ['Take library books to people at home', 'Choose the books with them, deliver them and stay for a chat. About an hour a fortnight.', DemoCommunityPeople::TOWN, 'Books, listening', -110, [['owen', 'approved', 'I can read them aloud as well.'], ['janice', 'approved', 'I would like to do this near Hollin Park.']], []],
                ['Saturday shelving', 'Two quiet hours putting things back in the right order.', 'The Old Library, Old Town', 'Knowing the alphabet', -60, [['hector', 'approved', 'I find it restful.']], [['Saturday', 0, '10:00', 2.0, 2], ['Saturday', 1, '10:00', 2.0, 2]]],
            ], [
                ['owen', 0, 1.5, 40, 'Two visits', 'approved'], ['owen', 0, 1.5, 12, 'Two visits', 'approved'], ['janice', 0, 1.0, 18, 'One visit', 'approved'], ['hector', 1, 2.0, 30, 'Fiction, A to M', 'approved'], ['hector', 1, 2.0, 5, 'Fiction, N to Z', 'pending'],
            ], [['beverley', 5, 'They let us run the book swap here and never once complained about the noise.']]],
            'canal' => ['Canal Keepers', 'We pick litter, paint benches and keep the canal path pleasant for walkers, cyclists and ducks.', 'canal', 'rhiannon', 'Second Sunday of the month, 9.30 am', 210, 'active', [
                ['Towpath clear-up', 'Gloves, bags and litter pickers provided. Two hours outdoors and a hot drink afterwards.', 'Canal Basin, Canal Row', 'None needed', -30, [['adaeze', 'approved', 'I run along here, so it is only fair.'], ['meiling', 'approved', 'Count me in.'], ['gareth', 'approved', 'I can bring a barrow.']], [['Sunday', 1, '09:30', 2.0, 12]]],
            ], [
                ['adaeze', 0, 2.0, 28, 'Towpath clear-up', 'approved'], ['meiling', 0, 2.0, 28, 'Towpath clear-up', 'approved'], ['gareth', 0, 2.5, 28, 'Towpath clear-up and one shopping trolley', 'approved'],
            ], [['linda', 5, 'The dogs and I notice the difference.']]],
            'allotments' => ['Nether End Allotment Association', 'Forty plots, one shed and a waiting list that moves faster than you would think.', 'allotments', 'graham', 'Last Thursday of the month, 7 pm', 180, 'active', [
                ['Plot buddy', 'Water and weed for a plot holder who is away or unwell. An hour here and there.', 'Nether End allotments', 'None needed', -100, [['desmond', 'approved', 'Point me at the weeds.']], []],
                ['Plant stall helper', 'Sell seedlings, take the money and give out advice with confidence.', 'Nether End allotments', 'Plants, or willing to learn', 10, [['nerys', 'approved', 'I will bring labels in two languages.']], [['Saturday', 2, '10:00', 3.0, 3]]],
            ], [
                ['desmond', 0, 2.0, 48, 'Two plots watered and weeded', 'approved'], ['desmond', 0, 1.5, 20, 'Leaves cleared and beds covered', 'approved'],
            ], [['stuart', 5, 'Friendly, tidy and generous with the spare beans.']]],
            'radio' => [DemoCommunityPeople::TOWN . ' Community Radio', 'A small online station run by volunteers. Local news, local music and the shipping forecast, for no particular reason.', 'radio', 'owen', null, 3, 'pending', [], [], []],
        ];
    }

    /**
     * [title, one-line summary, text, paid / volunteer / timebank, commitment, category, skills, hours a week, credits,
     *  lowest hourly pay, highest, organisation, posted by, days ago, days until it closes].
     *
     * @return list<array{0: string, 1: string, 2: string, 3: string, 4: string, 5: string, 6: string, 7: float|null, 8: float|null, 9: float|null, 10: float|null, 11: string, 12: string, 13: int, 14: int}>
     */
    public static function vacancies(): array
    {
        return [
            ['Treasurer for the allotments', 'One evening a month and a good spreadsheet', 'Our treasurer is stepping down after nine years. We need somebody who can look after a small set of accounts, pay the water bill and give a short report at meetings. We will show you everything.', 'volunteer', 'flexible', 'Finance', 'Bookkeeping, reliability', 1.0, null, null, null, 'allotments', 'graham', 26, 20],
            ['Poster design for the plant stall', 'A one-off job for somebody with a good eye', 'We would like a poster that people notice from across the road. You choose the style. We supply the words, and Rosalind will check the spelling.', 'timebank', 'one_off', 'Design', 'Design, lettering', null, 3.0, null, null, 'allotments', 'graham', 13, 12],
            ['Lunch club cook', 'Two mornings a week in a cheerful kitchen', 'Plan and cook a hot lunch for thirty people with a team of volunteers. You will need a food hygiene certificate, or be willing to get one, and a sense of humour.', 'paid', 'part_time', 'Catering', 'Cooking for groups, food hygiene', 10.0, null, 13.5, 14.5, 'lunch', 'bronwen', 9, 21],
        ];
    }

    /**
     * [who, title, text, so far, target, days ago, days until the deadline, finished, check-ins [days ago, per cent, note, mood]].
     *
     * @return list<array{0: string, 1: string, 2: string, 3: float, 4: float, 5: int, 6: int, 7: bool, 8: list<array{0: int, 1: float, 2: string, 3: string}>}>
     */
    public static function goals(): array
    {
        return [
            ['delroy', 'Send my own invoices', 'My sister has done this for me for eleven years. She has asked me to stop ringing her.', 5.0, 5.0, 100, -40, true, [[70, 60.0, 'Three sent. One was even right first time.', 'good'], [45, 100.0, 'Five in a row without help. I rang my sister to tell her.', 'great']]],
            ['kathleen', 'Make a hundred friendly phone calls', 'Some of the people I ring now ring me back, which I am counting.', 64.0, 100.0, 130, 60, false, [[60, 40.0, 'Slow and steady.', 'good'], [10, 64.0, 'More than halfway and I have not run out of things to say.', 'great']]],
            ['arthur', 'Teach ten people to play chess', 'Beating me is not required.', 6.0, 10.0, 160, 90, false, [[37, 50.0, 'Hector is coming on far too quickly.', 'good']]],
            ['winifred', 'Learn one new thing on my phone each week', 'Last week it was video calls. Next week, the map.', 7.0, 12.0, 55, 35, false, [[27, 33.0, 'I sent a photograph to the wrong person. They liked it.', 'okay'], [7, 58.0, 'Video calls!', 'great']]],
            ['gillian', 'Copy out my mother’s recipes', 'There are forty cards. I can read most of the handwriting.', 14.0, 40.0, 62, 40, false, [[18, 35.0, 'Fourteen done. Nobody can tell me how much “the usual amount” is.', 'good']]],
            ['rosalind', 'Order dinner in Spanish', 'All of it, including the pudding, without pointing.', 6.0, 10.0, 115, 45, false, [[80, 30.0, 'I can order the drinks.', 'motivated'], [21, 60.0, 'Starters are going well. Main courses are ambitious.', 'good']]],
            ['rosalind', 'Walk the whole canal path', 'Nine miles from end to end, not all on the same day.', 5.0, 9.0, 75, 30, false, [[15, 55.0, 'Past the second lock. Kathleen brought the flask.', 'good']]],
        ];
    }

    /**
     * [author, days ago, title, summary, text in HTML].
     *
     * @return list<array{0: string, 1: int, 2: string, 3: string, 4: string}>
     */
    public static function articles(): array
    {
        return [
            ['philippa', 140, 'How time credits work', 'One hour of help earns one time credit. Here is what that means in practice.', '<p>One hour of help earns one time credit. You can spend that credit on an hour of help from anybody else in the timebank. That is the whole idea.</p><h2>Every hour is worth the same</h2><p>An hour of dog walking is worth the same as an hour of joinery. We are not saying that the jobs are the same. We are saying that the people are.</p><h2>You do not have to pay back the same person</h2><p>Desmond weeds Arthur’s front garden. Arthur teaches Stuart to play chess. Stuart cuts Rosalind’s hedge, and Rosalind gives Winifred a lift. Nobody owes anybody anything, and four jobs are done.</p><h2>You start with five</h2><p>Every new member gets five credits, so you can ask for help before you have given any. Most people find that asking is the harder part.</p>'],
            ['bernadette', 85, 'Meet the repair café team', 'Six people, one long table and a great many screwdrivers.', '<p>One Saturday a month the main hall fills with bicycles, lamps, jumpers and clocks. Behind the tables you will find some of our busiest members.</p><p><strong>Callum</strong> looks after bicycles and will show you how to do it yourself, whether or not you asked. <strong>Ronald</strong> takes the quiet corner and anything that ticks. <strong>Maureen</strong> has the sewing machine, and <strong>Tomasz</strong> has the wood glue.</p><h2>What should I bring?</h2><p>Anything you can carry. If it cannot be mended, we will tell you so honestly, and we will usually give you a cup of tea to make up for it.</p>'],
            ['bernadette', 38, 'Five easy first exchanges', 'Not sure where to start? These all take an hour or less.', '<p>The first exchange is the hardest one to arrange. Here are five that our members say were easy.</p><ol><li><strong>Company for a walk.</strong> You both get some fresh air.</li><li><strong>A lift to the shops.</strong> You were probably going anyway.</li><li><strong>Help with a form.</strong> Two heads are better than one.</li><li><strong>Something small put up or put right.</strong> A shelf, a hook or a door that sticks.</li><li><strong>An hour of a language.</strong> No tests, plenty of tea.</li></ol><p>If you would like some help to arrange one, find Bernadette at the coffee morning.</p>'],
            ['philippa', 11, 'We have been offered a shop', 'Six months, one big window and no steps. What should we do with it?', '<p>The empty shop on Canal Row is ours to use for six months. It has a large window, a small kitchen and level access from the street.</p><p>We would like members to decide what happens there. You can add an idea, or vote for somebody else’s, on the <strong>Ideas</strong> page. The four ideas so far include a weekly repair café and a pot of soup.</p><p>The idea with the most support gets a start-up budget of £200 and as many volunteers as we can find.</p>'],
        ];
    }

    /** @return array<string, string> slug => name */
    public static function resourceCategories(): array
    {
        return ['getting-started' => 'Getting started', 'meeting-people' => 'Meeting people', 'using-the-hall' => 'Using the hall'];
    }

    /**
     * [category, title, summary, text in HTML, days ago, times opened].
     *
     * @return list<array{0: string, 1: string, 2: string, 3: string, 4: int, 5: int}>
     */
    public static function resources(): array
    {
        return [
            ['getting-started', 'Your first week', 'A one-page guide for new members.', '<h2>Day one</h2><p>Add a few lines about yourself. Say what you enjoy, not only what you are good at.</p><h2>Day two</h2><p>Post one offer and one request. The request matters just as much: somebody is waiting to be asked.</p><h2>By the end of the week</h2><p>Come to the coffee morning, or send a message to the coordinator and ask for an introduction.</p>', 200, 86],
            ['getting-started', 'How to agree an exchange', 'What to settle before you start.', '<ul><li>What is the job, and roughly how long will it take?</li><li>Where and when will you meet?</li><li>Who is paying for any materials?</li><li>How will you let each other know if something changes?</li></ul><p>When it is done, you both confirm the hours and the credits move across.</p>', 190, 71],
            ['meeting-people', 'Meeting somebody for the first time', 'Sensible habits that everyone follows.', '<p>Meet in the hall or at the coffee morning first if you would prefer to. Tell somebody where you are going. Keep messages on the website until you know each other.</p><p>If anything does not feel right, you can stop at any time. Tell the coordinator and we will deal with it.</p>', 185, 64],
            ['using-the-hall', 'Opening up and locking up', 'Where the keys, lights and heating are.', '<ol><li>Collect the keys from the key safe. The coordinator has the code.</li><li>Lights are on the left. Heating is on the right.</li><li>Before you go: windows, urn, lights, door.</li></ol>', 120, 33],
            ['using-the-hall', 'Planning an event', 'A checklist you can follow.', '<ul><li>Pick a date and check the hall diary.</li><li>Put the event on the website at least two weeks before.</li><li>Ask for two helpers: one for the door and one for the tea.</li><li>Say clearly whether there are steps, parking and a quiet space.</li></ul>', 96, 41],
        ];
    }

    /**
     * Conversations: [one person, the other, about this listing, days ago it began, lines [who, text], how many of the last lines are unread].
     *
     * @return list<array{0: string, 1: string, 2: string|null, 3: int, 4: list<array{0: string, 1: string}>, 5: int}>
     */
    public static function conversations(): array
    {
        return [
            ['stuart', 'beverley', 'fences', 12, [['stuart', 'I can replace those two panels. If you give me twenty pounds I will do it sooner.'], ['beverley', 'I thought we paid in hours?'], ['stuart', 'We do! I meant the petrol to fetch the panels. Sorry, I put that badly.']], 0],
            ['pauline', 'patrick', 'van', 3, [['pauline', 'I have an old mattress to take to the tip. Would it fit in the van?'], ['patrick', 'Easily. The coordinator has to agree first, then we can pick a morning.']], 1],
            ['winifred', 'delroy', 'decorating', 2, [['winifred', 'Do I need to move the wardrobe?'], ['delroy', 'Leave the wardrobe to me. Choose your colour and I will do the worrying.']], 1],
            ['maureen', 'rosalind', 'station_lifts', 7, [['maureen', 'Could you run me to the wool shop and back? I have run out of green.'], ['rosalind', 'Of course. After lunch tomorrow?'], ['maureen', 'Perfect. I will be at the gate at two.'], ['maureen', 'Thank you for today. I have confirmed the hour.']], 0],
            ['gillian', 'rosalind', 'gillian_lift', 8, [['rosalind', 'I saw that you need a lift to the eye clinic. I am free that afternoon.'], ['gillian', 'You are very kind. They say about an hour and a half.'], ['rosalind', 'I will bring a book and wait.'], ['gillian', 'Then I shall recommend one.'], ['gillian', 'Is half past one all right? It gives us time to find the right door.']], 1],
            ['sunita', 'rosalind', 'yoga', 5, [['rosalind', 'Is chair yoga suitable for somebody who creaks?'], ['sunita', 'It is designed for people who creak.'], ['rosalind', 'Then I am your ideal student.'], ['sunita', 'See you at eleven. Bring a cushion.']], 0],
            ['bernadette', 'rosalind', null, 6, [['bernadette', 'Would you sit with our two newest members at the coffee morning?'], ['rosalind', 'I would love to.'], ['bernadette', 'Thank you. You are very good at it.']], 0],
            ['marcus', 'rosalind', 'rosalind_photos', 1, [['marcus', 'I can help with the photographs. How many are there, roughly?'], ['rosalind', 'Roughly? Eleven thousand.'], ['marcus', 'Right. We may need biscuits.']], 1],
            ['pauline', 'bernadette', null, 4, [['pauline', 'I have put my first offer on the website. Did I do it right?'], ['bernadette', 'You did. I will check it over and it will be up shortly.'], ['pauline', 'Thank you! I was worried that I had pressed the wrong button.']], 1],
            ['owen', 'bernadette', null, 3, [['owen', 'I have sent in the details for the community radio. Is there anything else you need from me?'], ['bernadette', 'I will look at it this week. Do you really need the shipping forecast?'], ['owen', 'Everybody needs the shipping forecast.']], 1],
            ['gillian', 'noor', 'typing', 2, [['gillian', 'I have forty recipe cards in my mother’s handwriting. Would you type some of them up?'], ['noor', 'I would love to. Old handwriting is my favourite kind.'], ['noor', 'Shall I collect them after our hour of English?']], 1],
            ['beverley', 'janice', 'cards', 1, [['beverley', 'Somebody noticed that the day you are free has changed. Could you put it in your offer?'], ['janice', 'Of course. It is Thursdays now. Thank you for telling me.']], 1],
            ['philippa', 'meiling', null, 2, [['philippa', 'The newsletter is ready. Would you read it before it goes out?'], ['meiling', 'Done. One comma has moved. Nothing else.'], ['philippa', 'Two pairs of eyes are always better than one.']], 1],
            ['bernadette', 'philippa', null, 5, [['bernadette', 'Two new people are waiting to join and there is an organisation to check.'], ['philippa', 'Thank you. I will do the organisation if you look after the people.'], ['bernadette', 'Deal.']], 0],
        ];
    }

    /**
     * Thank-you notes: [from, to, days ago, message, shown on their profile].
     *
     * @return list<array{0: string, 1: string, 2: int, 3: string, 4: bool}>
     */
    public static function thankYous(): array
    {
        return [
            ['nerys', 'rosalind', 43, 'Thank you for driving at two miles an hour so that my seedlings arrived in one piece.', true],
            ['winifred', 'rosalind', 29, 'You waited until my light was on. I noticed, and it meant a great deal.', true],
            ['eilidh', 'rosalind', 13, 'You saved my poster, my event and quite possibly my reputation.', true],
            ['pauline', 'rosalind', 15, 'Thank you for sitting with me on my first day.', false],
            ['noor', 'gillian', 12, 'You never once finished a sentence for me. Thank you for waiting.', true],
            ['zofia', 'imran', 19, 'I got the job. You were right about the opening line.', true],
            ['arthur', 'linda', 38, 'Biscuit and I are both very grateful.', true],
            ['winifred', 'priya', 7, 'You have given me back my sister’s face.', true],
            ['kathleen', 'yusuf', 63, 'For waiting, for the warm car and for the tea.', true],
        ];
    }

    /**
     * Jobs shared by several people: [title, text, organiser, status, hours in all, days ago, helpers, people helped].
     *
     * @return list<array{0: string, 1: string, 2: string, 3: string, 4: float, 5: int, 6: list<string>, 7: list<string>}>
     */
    public static function sharedJobs(): array
    {
        return [
            ['Paint the small meeting room', 'Two coats, one long morning. Delroy brings the brushes and the hall supplies the paint and the lunch.', 'delroy', 'active', 12.0, 10, ['delroy', 'adaeze', 'rhiannon', 'tomasz'], ['bernadette', 'philippa']],
            ['Clear the churchyard path', 'Cut back the brambles so that people can get past with a walking frame or a wheelchair.', 'stuart', 'pending_participants', 6.0, 4, ['stuart', 'desmond', 'rosalind'], ['winifred', 'arthur']],
        ];
    }
}
