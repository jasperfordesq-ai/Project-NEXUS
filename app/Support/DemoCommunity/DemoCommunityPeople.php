<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Support\DemoCommunity;

/**
 * The people of the demo community, what they offer and ask for, and every
 * exchange between them. 🔴 All of it is invented, the town included.
 *
 * Rules for anyone adding to it:
 *  - first names are unique, because members only ever see first names;
 *  - no surname appears in any text, and no surname is an ordinary word;
 *  - adults only: nothing about children or schools;
 *  - no seasons, months or years, so it reads well on any day;
 *  - no real people, places, organisations or brands.
 */
final class DemoCommunityPeople
{
    /** What the community is called. */
    public const NAME = 'NEXUS Demo Timebank';

    /** The invented town it is in. Every address, hall and story uses this. */
    public const TOWN = 'Brambleford';

    /**
     * The accounts a presenter signs in as, and the only ones with a password.
     * Two sets, so that two people can each keep their own password and phone code.
     */
    public const PRESENTERS = [
        'member' => 'rosalind', 'coordinator' => 'bernadette', 'administrator' => 'philippa',
        'member2' => 'gillian', 'coordinator2' => 'beverley', 'administrator2' => 'meiling',
    ];

    /**
     * key => [first name, last name, days since joining, part of town, tagline, about, offers, would like, free when].
     *
     * @return array<string, array{0: string, 1: string, 2: int, 3: string, 4: string, 5: string, 6: list<string>, 7: list<string>, 8: string}>
     */
    public static function members(): array
    {
        return [
            'philippa' => ['Philippa', 'Wrigglesworth', 720, 'Old Town', 'Looks after the website and the paperwork', 'I keep the website running and the accounts straight. If something on here looks odd, tell me and I will sort it out.', ['Bookkeeping', 'Minute taking'], ['Gardening'], 'Weekday evenings'],
            'bernadette' => ['Bernadette', 'Colclough', 700, 'Old Town', 'Your timebank coordinator', 'I match people up, look after new members and put the kettle on. You will find me in the hall on Tuesdays and Thursdays.', ['Introductions', 'Form filling'], ['Sewing'], 'Tuesdays and Thursdays'],
            'maureen' => ['Maureen', 'Tisdale', 640, 'Old Town', 'Never without a needle and thread', 'Retired dressmaker. I take up curtains, mend zips and can usually rescue a favourite coat. I joined to get to know my neighbours and stayed for the company.', ['Sewing', 'Alterations', 'Knitting'], ['Gardening', 'Lifts'], 'Most afternoons'],
            'desmond' => ['Desmond', 'Okorie', 610, 'Millside', 'Happy in any garden', 'I looked after parks for thirty years and still like to be outdoors. Hedges, borders, raised beds: if it grows, I will have a go.', ['Gardening', 'Hedge trimming', 'Composting'], ['Computer help', 'Cooking'], 'Mornings'],
            'priya' => ['Priya', 'Raghavan', 590, 'Station Quarter', 'Patient with computers, and with people', 'I work with computers by day. In the evenings I help people get on with their phones, tablets and printers, at their own pace.', ['Computer help', 'Phones and tablets', 'Printers'], ['Cooking', 'French'], 'Evenings and Saturdays'],
            'callum' => ['Callum', 'Dewhurst', 575, 'Canal Row', 'Bikes, mostly', 'I run the bike bench at the repair café. I can true a wheel, fix a puncture or show you how to do it yourself.', ['Bicycle repair', 'Small repairs'], ['Baking', 'Guitar', 'Chess'], 'Weekends'],
            'bronwen' => ['Bronwen', 'Prosser', 560, 'Nether End', 'Sourdough and a chat', 'I bake most days and always make too much. I also help at the Wednesday lunch club.', ['Baking', 'Cooking'], ['Small repairs'], 'Mornings'],
            'tomasz' => ['Tomasz', 'Wilczek', 540, 'Hollin Park', 'Give me a shelf and a spirit level', 'Joiner by trade. Small jobs around the house are no trouble: doors that stick, shelves, flat-pack furniture.', ['Small repairs', 'Flat-pack furniture', 'Carpentry'], ['Proofreading', 'Computer help'], 'Evenings'],
            'yusuf' => ['Yusuf', 'Karimi', 520, 'Station Quarter', 'Good driver, better listener', 'I have a car and most mornings free, so I give lifts to appointments and wait if you need me to.', ['Lifts', 'Shopping'], ['Sewing', 'Polish'], 'Weekday mornings'],
            'gillian' => ['Gillian', 'Pettifer', 505, 'Old Town', 'Letters, forms and plain English', 'I was a librarian. I help with forms, letters and anything else that needs a second pair of eyes.', ['Forms and letters', 'Proofreading'], ['Lifts', 'Yoga'], 'Weekdays'],
            'kwame' => ['Kwame', 'Ansah', 480, 'Millside', 'Bass player, cook, slow decorator', 'I play bass in a covers band and teach beginners. My front room has been half painted for a year, which is how I found the timebank.', ['Guitar and bass', 'Cooking'], ['Decorating', 'Budgeting'], 'Evenings'],
            'linda' => ['Linda', 'Cartmell', 470, 'Hollin Park', 'Dog person', 'I have two rescue greyhounds of my own, so one more on the walk makes no difference.', ['Dog walking', 'Pet sitting'], ['Computer help', 'Fencing'], 'Early mornings and evenings'],
            'rhiannon' => ['Rhiannon', 'Maddocks', 455, 'Canal Row', 'Walk with me', 'I lead the Sunday walking group. Flat routes, no rush, and always a café at the end.', ['Walking company', 'Map reading'], ['Bicycle repair', 'Decorating'], 'Weekends'],
            'arthur' => ['Arthur', 'Lidgate', 450, 'Old Town', 'Eighty-four and still learning', 'I was a signalman on the railway. My knees have retired but the rest of me has not. I teach chess and I enjoy a visitor.', ['Chess', 'Local history'], ['Dog walking', 'Gardening'], 'Afternoons'],
            'fatima' => ['Fatima', 'Benhaddou', 430, 'Station Quarter', 'French, Arabic and very good mint tea', 'I hold conversation lessons at my kitchen table. Beginners are welcome, and so are people who learned it once and forgot.', ['French', 'Arabic'], ['Bicycle repair', 'Small repairs'], 'Weekday evenings'],
            'rosalind' => ['Rosalind', 'Thackray', 425, 'Old Town', 'Always up for learning something new', 'I give lifts and check other people’s spelling. Since I joined I have learned to bake bread, mend a puncture and say good morning in Welsh.', ['Lifts', 'Proofreading'], ['Gardening', 'Baking', 'Languages'], 'Weekday afternoons'],
            'folasade' => ['Folasade', 'Adeniran', 415, 'Millside', 'Hair, colour and good company', 'I have cut hair for twenty years. I visit people at home when the salon is hard to reach.', ['Haircuts', 'Good company'], ['Small repairs', 'Dog walking'], 'Mondays and Wednesdays'],
            'graham' => ['Graham', 'Thistlewood', 400, 'Nether End', 'Allotment fourteen', 'Retired engineer with an allotment that grows more than I can eat. I service mowers and sharpen tools.', ['Tool sharpening', 'Mower servicing', 'Growing vegetables'], ['Haircuts'], 'Most days'],
            'meiling' => ['Meiling', 'Tsang', 385, 'Canal Row', 'Numbers do not scare me', 'Bookkeeper. I help people set up a simple household budget, and I look after the website and the accounts with Philippa.', ['Budgeting', 'Bookkeeping'], ['French', 'Spanish'], 'Evenings'],
            'patrick' => ['Patrick', 'Geraghty', 370, 'Hollin Park', 'Have van, will help', 'I have a small van and a strong back. Tip runs, sofas and once, a piano.', ['Van and lifting', 'Tip runs'], ['Forms and letters'], 'Saturdays'],
            'eilidh' => ['Eilidh', 'Macrossan', 350, 'Old Town', 'Fiddle and photographs', 'I take photographs at community events and teach beginners the fiddle.', ['Photography', 'Fiddle'], ['Sewing', 'Welsh'], 'Weekends'],
            'harpreet' => ['Harpreet', 'Dhanda', 330, 'Station Quarter', 'It is easier than it looks', 'I run cookery evenings and like showing people that a proper curry is easier than they think.', ['Cooking'], ['Gardening', 'Carpentry'], 'Thursdays and Fridays'],
            'sunita' => ['Sunita', 'Parekh', 315, 'Millside', 'Gentle yoga, chair or mat', 'Yoga teacher. I run the chair yoga class and visit people at home when they cannot get out.', ['Yoga', 'Relaxation'], ['Sewing', 'Web pages'], 'Mornings'],
            'ronald' => ['Ronald', 'Ackerley', 300, 'Nether End', 'If it ticks, I can mend it', 'Clocks, radios and record players. I like the quiet jobs.', ['Clock repair', 'Radios'], ['Cooking', 'Lifts'], 'Any time'],
            'zofia' => ['Zofia', 'Nowicka', 290, 'Canal Row', 'Polish lessons and pierogi', 'I came to ' . self::TOWN . ' for a year and never left. I teach Polish, from first words upwards.', ['Polish', 'Cooking'], ['Forms and letters', 'Bicycle repair'], 'Evenings'],
            'delroy' => ['Delroy', 'Pinnock', 275, 'Hollin Park', 'Paint on my shoes since I was twenty', 'Decorator. I would rather paint with you than for you, so that you can do the next room yourself.', ['Decorating', 'Wallpapering'], ['Computer help', 'Haircuts'], 'Weekdays'],
            'beverley' => ['Beverley', 'Ormerod', 260, 'Old Town', 'Good at lists', 'I sort out cupboards, sheds and garages. I also run the book swap, and look after the timebank when Bernadette is away.', ['Decluttering', 'Organising'], ['Van and lifting', 'Clock repair'], 'Weekday mornings'],
            'imran' => ['Imran', 'Chaudry', 245, 'Station Quarter', 'CVs and interview practice', 'I have read a great many job applications and I know what makes one stand out.', ['CV help', 'Interview practice'], ['Baking', 'Budgeting'], 'Evenings'],
            'nerys' => ['Nerys', 'Llewellin', 230, 'Nether End', 'Welsh speaker, keen gardener', 'I teach Welsh to anyone who would like to try. No tests, plenty of songs.', ['Welsh', 'Plant care'], ['Small repairs', 'Lifts'], 'Afternoons'],
            'kathleen' => ['Kathleen', 'Duggleby', 215, 'Millside', 'The kettle is always on', 'I phone people who would like a chat, and I iron while the radio is on.', ['Friendly phone calls', 'Ironing'], ['Lifts', 'Walking company'], 'Most days'],
            'marcus' => ['Marcus', 'Fairclough', 200, 'Canal Row', 'Web pages and wobbly tables', 'I build simple websites for small groups, and I can fix most things with a bit of wood glue.', ['Web pages', 'Computer help'], ['Guitar', 'French'], 'Evenings'],
            'adaeze' => ['Adaeze', 'Nwosu', 185, 'Station Quarter', 'Two left feet welcome', 'I moved here for work and wanted to meet people away from a screen. I can teach you to dance.', ['Dance'], ['Walking company', 'Decorating'], 'Weekends'],
            'hector' => ['Hector', 'Quiroga', 170, 'Old Town', 'Spanish over coffee', 'I was a translator. Bring a newspaper and we will read it together, slowly.', ['Spanish'], ['Chess', 'Forms and letters'], 'Mornings'],
            'janice' => ['Janice', 'Tattersall', 155, 'Hollin Park', 'Cards, ink and calm', 'I make cards and do neat lettering. It is a good way to spend a wet afternoon.', ['Card making', 'Lettering'], ['Computer help', 'Drawing'], 'Afternoons'],
            'stuart' => ['Stuart', 'Kilbride', 140, 'Millside', 'Fences, gates and hedges', 'I work shifts, so I am often free when other people are not. Outdoor jobs are my favourite.', ['Fencing', 'Hedge trimming'], ['Haircuts', 'Chess'], 'Changes week to week'],
            'leila' => ['Leila', 'Farahani', 120, 'Canal Row', 'Everyone can draw', 'I teach drawing to people who say they cannot draw. They always can.', ['Drawing'], ['Bicycle repair', 'Van and lifting'], 'Weekday evenings'],
            'owen' => ['Owen', 'Penhallow', 100, 'Nether End', 'Quizmaster', 'I write the quiz for the monthly social, and I read aloud for people whose eyes are tired.', ['Reading aloud', 'Quizzes'], ['Cooking', 'Bicycle repair'], 'Evenings'],
            'winifred' => ['Winifred', 'Eccleshall', 85, 'Old Town', 'Eighty-one and new to all this', 'My neighbour signed me up. I make chutney and I can name every plant in the churchyard.', ['Preserves', 'Naming plants'], ['Computer help', 'Lifts'], 'Mornings'],
            'gareth' => ['Gareth', 'Blenkinsop', 60, 'Hollin Park', 'Tools to lend, time to spare', 'I have a garage full of tools that I hardly use. You are welcome to them, and to advice on how not to drill through a pipe.', ['Tool lending', 'DIY advice'], ['Cooking'], 'Weekends'],
            'noor' => ['Noor', 'Haddadin', 40, 'Station Quarter', 'Learning, helping, meeting people', 'I am new to the town. I bake, I type quickly and I would like to practise my English.', ['Typing', 'Baking'], ['English', 'Cooking'], 'Weekday mornings'],
            'pauline' => ['Pauline', 'Cresswick', 22, 'Millside', 'Just joined', 'I heard about the timebank at the library and came to the coffee morning to see what it was. I came back the next week.', ['Ironing', 'Good company'], ['Small repairs', 'Walking company'], 'Most afternoons'],
        ];
    }

    /**
     * People who have asked to join and are waiting for the coordinator.
     *
     * @return array<string, array{0: string, 1: string, 2: int, 3: string, 4: string}>
     */
    public static function waiting(): array
    {
        return [
            'dilip' => ['Dilip', 'Vaghela', 3, 'Hollin Park', 'I saw the poster in the launderette. I can help with maths and spreadsheets and would like to learn to swim.'],
            'siobhan' => ['Siobhan', 'Tierney', 1, 'Canal Row', 'A friend is a member. I can offer lifts at weekends.'],
        ];
    }

    /**
     * key => [offer or request, member, category, title, description, hours, where, days since posted, tags].
     *
     * @return array<string, array{0: string, 1: string, 2: string, 3: string, 4: string, 5: float, 6: string, 7: int, 8: list<string>}>
     */
    public static function listings(): array
    {
        $home = 'home-garden';
        $tech = 'technology';
        $learn = 'education-tutoring';
        $well = 'health-wellness';
        $travel = 'transport';
        $arts = 'creative-arts';
        $office = 'professional-services';
        $community = 'community';
        $person = 'physical_only';
        $either = 'hybrid';
        $remote = 'remote_only';

        return [
            'sewing' => ['offer', 'maureen', $home, 'Sewing repairs and alterations', 'Hems, zips, buttons and curtains. Bring the item to me, or hand it over at the Tuesday coffee morning. Please bring your own zip if you need a particular colour.', 1.5, $person, 322, ['sewing', 'alterations', 'mending']],
            'gardening' => ['offer', 'desmond', $home, 'Garden tidy-up with a retired park keeper', 'Weeding, pruning, cutting back and advice on what to plant. I bring my own tools. I am happiest when you work alongside me and we have a cup of tea halfway.', 2.0, $person, 318, ['gardening', 'pruning', 'plants']],
            'computers' => ['offer', 'priya', $tech, 'Help with your phone, tablet or laptop', 'Slow computer, lost photographs, new phone or a printer that will not print. I explain as I go and I write the steps down for you to keep.', 1.0, $either, 316, ['computers', 'phones', 'tablets']],
            'lifts' => ['offer', 'yusuf', $travel, 'Lifts to appointments, with a driver who waits', 'I can take you to the doctor, the hospital or the bank, wait for you and bring you home. There is room for a folding wheelchair. Two days’ notice, please.', 1.5, $person, 312, ['lifts', 'driving', 'appointments']],
            'dogs' => ['offer', 'linda', $community, 'Dog walking, mornings or evenings', 'I walk my two along the canal every day and yours can come too. I like to meet the dog at your home first.', 1.0, $person, 308, ['dogs', 'walking']],
            'bikes' => ['offer', 'callum', $travel, 'Bicycle repairs, or learn to do your own', 'Punctures, brakes, gears and a general check-over. You pay for any parts. Bring it to the repair café or I can come to you.', 1.0, $person, 304, ['bicycles', 'repairs']],
            'odd_jobs' => ['offer', 'tomasz', $home, 'Shelves, sticking doors and flat-pack furniture', 'Small joinery jobs around the house. Send a photograph of the job first if you can, so I bring the right screws.', 1.5, $person, 300, ['joinery', 'shelves', 'flat-pack']],
            'forms' => ['offer', 'gillian', $office, 'Help with forms and letters', 'Application forms, letters to the council, complaints and thank-yous. We sit down together and get it done. What you tell me stays with me.', 1.0, $either, 296, ['forms', 'letters', 'writing']],
            'bread' => ['offer', 'bronwen', $learn, 'Learn to bake a simple loaf', 'Come to my kitchen and go home with a loaf and the recipe. No special equipment and no experience needed.', 2.0, $person, 292, ['baking', 'bread', 'cooking']],
            'guitar' => ['offer', 'kwame', $learn, 'Guitar and bass for beginners', 'Three chords and a song in the first hour. I have a spare guitar you can borrow.', 1.0, $person, 288, ['guitar', 'bass', 'music']],
            'walking' => ['offer', 'rhiannon', $well, 'Company for a walk, at your pace', 'Getting back on your feet, or would just like some company? I know every flat path in ' . self::TOWN . ' and every bench on the way.', 1.5, $person, 282, ['walking', 'company', 'fresh air']],
            'chess' => ['offer', 'arthur', $learn, 'Chess for beginners and the out of practice', 'I have a board, a sunny window and all afternoon. I will teach you the moves or give you a proper game.', 1.0, $person, 272, ['chess', 'games']],
            'french' => ['offer', 'fatima', $learn, 'French or Arabic conversation', 'We talk about ordinary things: food, weather, what you did today. I correct you gently. Online is fine too.', 1.0, $either, 266, ['french', 'arabic', 'languages']],
            'haircuts' => ['offer', 'folasade', $well, 'Haircuts at home', 'A tidy, a trim or a change of style, in your own chair. I bring everything, including the dustpan.', 1.0, $person, 262, ['hair', 'home visits']],
            'station_lifts' => ['offer', 'rosalind', $travel, 'Lifts to the shops or the station', 'I am usually free after lunch. Happy to help carry the bags in.', 1.0, $person, 252, ['lifts', 'shopping']],
            'sharpening' => ['offer', 'graham', $home, 'Garden tools sharpened and mowers serviced', 'Shears, secateurs, spades and hand mowers. A sharp tool is safer and half the work.', 1.0, $person, 242, ['tools', 'sharpening', 'mowers']],
            'budgeting' => ['offer', 'meiling', $office, 'A simple household budget, set up together', 'An hour, a cup of tea and one sheet of paper. We list what comes in and what goes out and you decide what to do about it.', 1.0, $either, 236, ['budgeting', 'money']],
            'van' => ['offer', 'patrick', $travel, 'Small van and two strong arms', 'One sofa, a load for the tip or a few boxes across town. You cover the fuel. Please be honest about the stairs.', 2.0, $person, 232, ['van', 'moving', 'lifting']],
            'history' => ['offer', 'arthur', $community, 'Railway stories for your group', 'Forty years in the signal box and photographs to prove it. An hour is about right, with time for questions.', 1.0, $person, 226, ['local history', 'talks']],
            'photos' => ['offer', 'eilidh', $arts, 'Photographs of your event or group', 'I take the pictures and send you the best twenty. I always ask people before I photograph them.', 2.0, $person, 222, ['photography', 'events']],
            'cooking' => ['offer', 'harpreet', $learn, 'Cook a proper curry from scratch', 'We shop for the spices, cook together and eat the results. I can make it as mild as you like.', 2.0, $person, 212, ['cooking', 'spices']],
            'yoga' => ['offer', 'sunita', $well, 'Chair yoga at home or in the hall', 'Slow, seated movement and breathing. Good for stiff shoulders and for people who think yoga is not for them.', 1.0, $person, 202, ['yoga', 'relaxation']],
            'clocks' => ['offer', 'ronald', $home, 'Clocks, radios and record players mended', 'I will look at anything with a spring or a dial. I will tell you honestly if it cannot be saved.', 2.0, $person, 192, ['clocks', 'radios', 'repairs']],
            'polish' => ['offer', 'zofia', $learn, 'Polish conversation, from first words upwards', 'For holidays, for neighbours or for fun. I bring worksheets and, sometimes, pierogi.', 1.0, $either, 182, ['polish', 'languages']],
            'decorating' => ['offer', 'delroy', $home, 'Paint a room together', 'You buy the paint, I bring the brushes and the know-how. By the end you will be able to do the next room without me.', 3.0, $person, 178, ['painting', 'decorating']],
            'decluttering' => ['offer', 'beverley', $home, 'Sort out a cupboard, shed or garage', 'Three piles: keep, pass on, let go. I do not judge and I never throw anything away without asking.', 2.0, $person, 168, ['tidying', 'organising']],
            'proofreading' => ['offer', 'rosalind', $office, 'Proofreading for letters, posters and newsletters', 'Send it over and I will send it back with the commas in the right places. Usually the same day.', 1.0, $remote, 162, ['proofreading', 'writing']],
            'cv' => ['offer', 'imran', $office, 'CV check and interview practice', 'I will read your CV as an employer would and tell you what I would ask. Practice interviews in person or by video.', 1.0, $either, 152, ['cv', 'interviews', 'work']],
            'welsh' => ['offer', 'nerys', $learn, 'Say hello in Welsh', 'Greetings, place names and a song or two. Croeso i bawb: everyone is welcome.', 1.0, $either, 148, ['welsh', 'languages']],
            'cards' => ['offer', 'janice', $arts, 'Hand-made cards and neat lettering', 'Make a card for someone you have been meaning to write to. I have paper, ink and far too much ribbon.', 1.0, $person, 142, ['cards', 'lettering', 'crafts']],
            'phone_calls' => ['offer', 'kathleen', $community, 'A friendly phone call each week', 'If the house is a bit quiet, I will ring at a time that suits you. We can talk about anything or nothing much.', 0.5, $remote, 140, ['phone', 'company']],
            'web_page' => ['offer', 'marcus', $tech, 'A simple web page for your group', 'One clear page with who you are, when you meet and how to get in touch. I show you how to update it yourself.', 2.0, $remote, 132, ['websites', 'groups']],
            'spanish' => ['offer', 'hector', $learn, 'Spanish over coffee', 'Bring a newspaper, a recipe or a question. All levels, and no tests.', 1.0, $either, 124, ['spanish', 'languages']],
            'fences' => ['offer', 'stuart', $home, 'Fence panels, gates and hedges', 'I can replace a panel, rehang a gate or cut a hedge back to size. You supply the materials.', 2.0, $person, 112, ['fences', 'gates', 'hedges']],
            'dance' => ['offer', 'adaeze', $well, 'Learn a few dance steps', 'Enough to enjoy yourself at a wedding. Kitchen, living room or hall: anywhere with a bit of floor.', 1.0, $person, 98, ['dance', 'music']],
            'drawing' => ['offer', 'leila', $arts, 'Drawing for people who say they cannot draw', 'Pencil, paper and something ordinary to look at. You will surprise yourself in the first half hour.', 1.5, $person, 96, ['drawing', 'art']],
            'reading' => ['offer', 'owen', $community, 'Reading aloud, in person or by phone', 'Novels, newspapers, letters, poetry. I do some of the voices.', 1.0, $either, 72, ['reading', 'company']],
            'chutney' => ['offer', 'winifred', $learn, 'Make a batch of chutney with me', 'Bring whatever you have too much of. I have the jars, the vinegar and my mother’s recipe.', 2.0, $person, 54, ['preserves', 'cooking']],
            'tools' => ['offer', 'gareth', $home, 'Borrow a drill, a ladder or a pasting table', 'I will drop it off, show you how it works and collect it when you are done.', 0.5, $person, 38, ['tools', 'diy', 'lending']],
            'typing' => ['offer', 'noor', $office, 'Typing up notes, minutes or recipes', 'I type quickly and I like old handwriting. Send photographs of the pages, or I can collect them.', 1.0, $either, 7, ['typing', 'office']],

            'arthur_dog' => ['request', 'arthur', $community, 'A walk for Biscuit every few weeks', 'Biscuit is a small, polite terrier who would like to go further than I can manage. An hour on the canal path would make him very happy.', 1.0, $person, 256, ['dogs', 'walking']],
            'arthur_garden' => ['request', 'arthur', $home, 'Help to keep the front garden tidy', 'Mostly weeding and cutting back. I can hold the bag and tell you where everything is.', 1.5, $person, 248, ['gardening']],
            'desmond_tablet' => ['request', 'desmond', $tech, 'Help to set up a new tablet', 'It was a present and it is still in the box. I would like to look at photographs and see the weather.', 1.0, $person, 206, ['tablets', 'computers']],
            'bronwen_shelves' => ['request', 'bronwen', $home, 'Two shelves put up in the kitchen', 'I have the shelves and the brackets. I do not have a drill or the nerve.', 1.0, $person, 172, ['shelves', 'diy']],
            'kwame_paint' => ['request', 'kwame', $home, 'A second pair of hands to paint the front room', 'I have done one wall. There are three more. Dinner is included.', 3.0, $person, 156, ['painting', 'decorating']],
            'kathleen_lift' => ['request', 'kathleen', $travel, 'Lift to a hospital appointment', 'It is a morning appointment and two buses each way. I will be about an hour.', 1.5, $person, 134, ['lifts', 'appointments']],
            'zofia_letter' => ['request', 'zofia', $office, 'Check a cover letter for a job', 'One page. I would like it to sound like natural English.', 1.0, $remote, 102, ['writing', 'proofreading']],
            'rosalind_hedge' => ['request', 'rosalind', $home, 'Front hedge cut back', 'It has started to reach the pavement. I have shears and a step but not the arms for it.', 2.0, $person, 94, ['hedges', 'gardening']],
            'winifred_phone' => ['request', 'winifred', $tech, 'Patient help with a new mobile phone', 'I can answer it. I would like to be able to ring people back.', 1.0, $person, 62, ['phones']],
            'nerys_door' => ['request', 'nerys', $home, 'A back door that sticks', 'It opens if you know where to kick it. I would rather not have to.', 1.0, $person, 46, ['doors', 'joinery']],
            'leila_bike' => ['request', 'leila', $travel, 'New brakes for an old bicycle', 'I have bought the brake blocks. I need someone to fit them and show me how it is done.', 1.0, $person, 31, ['bicycles', 'repairs']],
            'ronald_suppers' => ['request', 'ronald', $learn, 'Teach me three easy suppers', 'I can do toast. I would like to do three other things.', 2.0, $person, 24, ['cooking']],
            'harpreet_beds' => ['request', 'harpreet', $home, 'Build two raised beds', 'The timber is cut and stacked by the shed. I need someone who has done it before.', 3.0, $person, 16, ['gardening', 'carpentry']],
            'patrick_letter' => ['request', 'patrick', $office, 'Make sense of a pension letter', 'It is four pages long and I have read it twice. I would like somebody to read it with me.', 1.0, $person, 15, ['letters', 'forms']],
            'eilidh_frames' => ['request', 'eilidh', $home, 'Twelve picture frames to hang', 'The photographs are framed and leaning against a wall. I would like them to be on the wall.', 2.0, $person, 13, ['pictures', 'diy']],
            'beverley_tall' => ['request', 'beverley', $home, 'Somebody tall, for an hour', 'The top cupboards have not been opened since I moved in. I can hold the chair and write the list.', 1.0, $person, 10, ['tidying', 'helping out']],
            'gillian_lift' => ['request', 'gillian', $travel, 'Lift to the eye clinic', 'They put drops in, so I cannot drive home. About an hour and a half altogether.', 1.5, $person, 12, ['lifts', 'appointments']],
            'noor_english' => ['request', 'noor', $learn, 'English conversation once a week', 'I read well but I speak slowly. I would like to talk about everyday things.', 1.0, $either, 11, ['english', 'languages']],
            'hall_chairs' => ['request', 'bernadette', $community, 'Set out chairs for the monthly social', 'Forty chairs, eight tables and one tea urn. Half an hour before doors open and half an hour after.', 1.0, $person, 9, ['events', 'helping out']],
            'rosalind_photos' => ['request', 'rosalind', $tech, 'Show me how to sort my photographs', 'There are thousands of them on my phone and I can never find the one I want.', 1.0, $either, 5, ['computers', 'photographs']],
            'pauline_pole' => ['request', 'pauline', $home, 'A curtain pole put up', 'The pole, the fixings and the biscuits are ready.', 1.0, $person, 4, ['diy']],
        ];
    }

    /**
     * Where each skill sits in the skills directory. Every skill a member offers or wants has to be in here.
     *
     * @return array<string, array{0: string, 1: string, 2: list<string>}> slug => [name, about, skills]
     */
    public static function skillThemes(): array
    {
        return [
            'technology' => ['Technology', 'Phones, computers and everything that beeps', ['Computer help', 'Phones and tablets', 'Printers', 'Radios', 'Typing', 'Web pages']],
            'home-garden' => ['Home & Garden', 'Mending, growing, cooking and tidying', [
                'Baking', 'Bicycle repair', 'Carpentry', 'Clock repair', 'Composting', 'Cooking', 'Decluttering', 'Decorating', 'DIY advice', 'Fencing', 'Flat-pack furniture',
                'Gardening', 'Growing vegetables', 'Hedge trimming', 'Ironing', 'Mower servicing', 'Naming plants', 'Plant care', 'Preserves', 'Small repairs', 'Tool lending',
                'Tool sharpening', 'Wallpapering',
            ]],
            'education-tutoring' => ['Education & Tutoring', 'Languages, history and learning together', ['Arabic', 'Chess', 'English', 'French', 'Languages', 'Local history', 'Map reading', 'Polish', 'Reading aloud', 'Spanish', 'Welsh']],
            'health-wellbeing' => ['Health & Wellbeing', 'Moving, resting and feeling well', ['Dance', 'Haircuts', 'Relaxation', 'Walking company', 'Yoga']],
            'arts-creative' => ['Arts & Creative', 'Music, making and pictures', ['Alterations', 'Card making', 'Drawing', 'Fiddle', 'Guitar', 'Guitar and bass', 'Knitting', 'Lettering', 'Photography', 'Sewing']],
            'professional-services' => ['Professional Services', 'Letters, forms and figures', ['Bookkeeping', 'Budgeting', 'CV help', 'Form filling', 'Forms and letters', 'Interview practice', 'Minute taking', 'Organising', 'Proofreading']],
            'transport-errands' => ['Transport & Errands', 'Lifts, shopping and walking the dog', ['Dog walking', 'Lifts', 'Pet sitting', 'Shopping', 'Tip runs', 'Van and lifting']],
            'community-social' => ['Community & Social', 'Company, a chat and a quiz', ['Friendly phone calls', 'Good company', 'Introductions', 'Quizzes']],
        ];
    }

    /**
     * A listing the coordinator has still to check.
     *
     * @return array{0: string, 1: string, 2: string, 3: string, 4: string, 5: float, 6: string, 7: int, 8: list<string>}
     */
    public static function listingToCheck(): array
    {
        return ['offer', 'pauline', 'home-garden', 'Ironing while the radio is on', 'A basket at a time. Drop it off after lunch and collect it the next day.', 1.0, 'physical_only', 2, ['ironing', 'laundry']];
    }

    /**
     * Finished exchanges, oldest first: [listing, the other person, hours, days ago, review from the person
     * helped, review from the helper]. A review starts with its star rating. The hours have to work out: nobody
     * can spend more than they have on the day.
     *
     * @return list<array{0: string, 1: string, 2: float, 3: int, 4?: string, 5?: string}>
     */
    public static function exchanges(): array
    {
        $exchanges = [
            ['lifts', 'gillian', 1.5, 286, '5 Yusuf was early, waited for me and brought me home by a prettier road. Could not have been kinder.', '5 Good company all the way there and back.'],
            ['gardening', 'harpreet', 2.0, 282, '5 Desmond knew what every plant was, including the ones I had been calling weeds. The border looks wonderful.'],
            ['computers', 'linda', 1.0, 278, '5 Priya found the photographs I thought I had lost and showed me how to do it again. Very patient.', '5 Linda had written her questions down, which made it easy.'],
            ['bikes', 'rhiannon', 1.0, 272, '5 Brakes, gears and a new chain. It has not run this well in years.'],
            ['bread', 'callum', 2.0, 268, '5 I went home with two loaves and have made one every week since.', '5 A natural. Washed up without being asked.'],
            ['sewing', 'yusuf', 1.5, 262, '5 Three pairs of trousers taken up, and Maureen would not hear of being thanked.'],
            ['guitar', 'callum', 1.0, 258, '5 Learned a whole song in the first hour. Kwame makes it feel easy.'],
            ['forms', 'patrick', 1.0, 256, '5 I had been putting that form off for a month. Gillian had it finished in an hour.', '5 Patrick brought cake. All forms should come with cake.'],
            ['odd_jobs', 'folasade', 1.5, 250, '5 Tomasz fixed the wardrobe door and noticed the shelf was about to go as well.'],
            ['french', 'meiling', 1.0, 246, '5 I understood more than I expected to. The mint tea helped.', '4 Meiling is a quick learner and asks good questions.'],
            ['forms', 'yusuf', 1.0, 245, '5 A clear head and a good pen. Letter sent the same day.'],
            ['sewing', 'eilidh', 1.0, 240, '5 My favourite coat has buttons again.'],
            ['bikes', 'fatima', 1.0, 240, '5 Callum showed me how to mend a puncture and then made me do it. Now I can.', '5 First puncture mended in under ten minutes.'],
            ['bikes', 'tomasz', 1.0, 238, '4 Good job on the gears. The back brake needed a second look, and Callum came back to do it.'],
            ['haircuts', 'graham', 1.0, 236, '5 Best haircut I have had in years, and I did not have to leave the house.'],
            ['station_lifts', 'maureen', 1.0, 232, '5 Rosalind carried my shopping in and stayed for a cup of tea.', '5 Maureen is a pleasure to drive. She navigates.'],
            ['guitar', 'callum', 1.0, 230],
            ['bread', 'rosalind', 2.0, 228, '5 Warm kitchen, clear instructions and a loaf I was proud of.', '5 Rosalind asked all the right questions.'],
            ['van', 'beverley', 2.0, 224, '5 Two trips to the tip and he swept the garage out afterwards.'],
            ['budgeting', 'kwame', 1.0, 220, '5 One sheet of paper and I finally know where the money goes.', '5 Honest about the takeaways, which is half the battle.'],
            ['chess', 'callum', 1.0, 215, '5 Lost in fourteen moves and learned something from every one of them.'],
            ['sharpening', 'desmond', 1.0, 214, '5 My shears cut like new. Graham does it properly.'],
            ['bikes', 'zofia', 1.0, 212, '5 Fast, friendly and explained everything.'],
            ['photos', 'rhiannon', 2.0, 208, '5 Eilidh caught the whole walking group laughing at once. We have it framed in the hall.', '5 A lovely group to photograph.'],
            ['walking', 'kathleen', 1.5, 204, '5 I had not walked that far since my operation. Rhiannon never once made me feel slow.', '5 Kathleen did better than she thinks.'],
            ['guitar', 'callum', 1.0, 203],
            ['bread', 'desmond', 2.0, 200, '5 I have grown plenty of things but never baked one before. Thank you, Bronwen.'],
            ['desmond_tablet', 'priya', 1.0, 198, '5 It is out of the box at last. I have looked at the weather nine times today.', '5 Desmond picked it up straight away.'],
            ['cooking', 'ronald', 2.0, 192, '5 I made a curry. Me. There were leftovers and I ate those too.', '5 Ronald chops an onion like a watchmaker.'],
            ['forms', 'kwame', 1.0, 190, '4 Very helpful. We needed one more document than I had brought, so the second half took a phone call.'],
            ['chess', 'callum', 1.0, 188, '5 Twenty-two moves this time.'],
            ['yoga', 'maureen', 1.0, 186, '5 I slept better that night than I have for months.'],
            ['station_lifts', 'ronald', 1.0, 185, '5 On time for the train with ten minutes to spare.', '5 Ronald told me the history of every clock we passed.'],
            ['sewing', 'sunita', 1.0, 180, '5 Curtains hemmed perfectly straight. My windows are not straight, so this was clever.'],
            ['guitar', 'marcus', 1.0, 178, '5 Great teacher. My neighbours may disagree.'],
            ['polish', 'yusuf', 1.0, 176, '5 I can now say good morning to half my street.', '5 Yusuf has a very good ear.'],
            ['bikes', 'beverley', 1.0, 173, '5 I expected to be told to buy a new one. It only needed some care.'],
            ['clocks', 'gillian', 2.0, 170, '5 My grandmother’s clock is ticking for the first time in twenty years. I cried a bit.', '5 A lovely old movement. It was a privilege to work on it.'],
            ['chess', 'callum', 1.0, 168],
            ['sewing', 'kwame', 1.5, 165, '5 Stage shirt repaired in time for the gig. Nobody noticed a thing.'],
            ['bronwen_shelves', 'tomasz', 1.0, 164, '5 Straight, strong and done in the time it took to boil the kettle twice.', '5 Everything was ready for me, and there was bread.'],
            ['decorating', 'adaeze', 3.0, 160, '5 Delroy taught me how to cut in properly. I have since done the hall by myself.', '5 Adaeze has a steadier hand than I had at that stage.'],
            ['cooking', 'priya', 2.0, 155, '5 We cooked for four and fed seven.'],
            ['decluttering', 'ronald', 2.0, 154, '5 I can see the back of the shed. There is a window in it.', '5 Ronald parted with eleven broken radios. I am very proud of him.'],
            ['computers', 'desmond', 1.0, 150, '5 Now I can send photographs of the garden as well as look at them.'],
            ['proofreading', 'tomasz', 1.0, 148, '5 My business cards are correct now. The old ones said “carpentery”.', '5 Quick job, nice man.'],
            ['kwame_paint', 'delroy', 3.0, 144, '5 The front room is finished. A year of looking at it, three hours of doing it.', '5 Good music, good dinner, good walls.'],
            ['forms', 'hector', 1.0, 140, '5 The council has written back already. Gillian knows how to ask.'],
            ['guitar', 'marcus', 1.0, 139],
            ['cv', 'zofia', 1.0, 138, '5 Two interviews in a fortnight after a year of nothing. Thank you, Imran.', '5 Zofia had all the experience. It just was not on the page.'],
            ['walking', 'adaeze', 1.5, 134, '5 I have lived here for months and had never seen the canal from that side.'],
            ['haircuts', 'tomasz', 1.0, 133, '5 Neat and quick, and no small talk unless you want it.'],
            ['kathleen_lift', 'yusuf', 1.5, 128, '5 Yusuf waited the whole time and had the heating on when I came out.', '5 Always a pleasure.'],
            ['phone_calls', 'ronald', 0.5, 124, '5 Kathleen could talk to a lamp post and the lamp post would enjoy it.'],
            ['proofreading', 'beverley', 1.0, 122, '5 The book swap poster now says what I meant it to say.', '5 Clear, cheerful and only one stray apostrophe.'],
            ['haircuts', 'desmond', 1.0, 120, '5 Very smart. My daughter asked who had done it.'],
            ['spanish', 'rosalind', 1.0, 118, '5 We read a recipe together and I ordered a coffee without panicking.', '5 Rosalind is brave about making mistakes. That is the whole secret.'],
            ['french', 'priya', 1.0, 115, '5 An hour of French flew by. Same time next month.'],
            ['web_page', 'sunita', 2.0, 112, '5 The class has its own page now, and I can change the times myself.', '4 Sunita knew exactly what she wanted, which is rare. We ran a little over.'],
            ['sewing', 'harpreet', 1.0, 110, '5 Apron pockets mended. They will outlast the apron.'],
            ['computers', 'tomasz', 1.0, 108, '5 The laptop was full of old photographs. Now it is quick again.'],
            ['haircuts', 'stuart', 1.0, 106, '5 Folasade came after my night shift. That is what I call service.'],
            ['fences', 'linda', 2.0, 102, '5 Two new panels and no more greyhounds next door.', '5 The dogs supervised.'],
            ['budgeting', 'imran', 1.0, 101, '5 Clear and practical. I should have done this years ago.'],
            ['computers', 'delroy', 1.0, 97, '5 I can now send an invoice without ringing my sister.'],
            ['zofia_letter', 'gillian', 1.0, 96, '5 Gillian changed six words and it sounded like me, only better.'],
            ['bread', 'imran', 2.0, 92, '5 I burned the first one. Bronwen says everyone does.', '5 The second one was very good indeed.'],
            ['rosalind_hedge', 'stuart', 2.0, 88, '5 Straight as a ruler, and he took the clippings away.', '5 A well-behaved hedge.'],
            ['odd_jobs', 'fatima', 1.5, 87, '5 A table that does not wobble. My students will miss the excitement.'],
            ['drawing', 'janice', 1.5, 84, '5 I drew a teapot and it looks like a teapot.', '5 Janice says she cannot draw. Janice is wrong.'],
            ['proofreading', 'imran', 1.0, 83, '4 Careful and quick. I should have sent the final version the first time.', '5 A good letter that only needed trimming.'],
            ['dance', 'janice', 1.0, 80, '5 I have not laughed so much in a long time.'],
            ['sewing', 'rhiannon', 1.0, 79, '5 New zip in my walking jacket. Good for another ten years.'],
            ['welsh', 'rosalind', 1.0, 78, '5 Bore da! I said it to everyone I met on the way home.', '5 A lovely accent already.'],
            ['computers', 'janice', 1.0, 76, '5 Priya wrote it all down in large print without my having to ask.'],
            ['cooking', 'desmond', 2.0, 75, '5 I brought the vegetables and Harpreet did the magic.'],
            ['sewing', 'bernadette', 1.0, 72, '5 The hall curtains have hems again. The whole coffee morning thanks you.'],
            ['french', 'marcus', 1.0, 70, '5 Patient, funny and very good at spotting when I am bluffing.'],
            ['cooking', 'owen', 2.0, 66, '5 I now own a rolling pin and know what it is for.'],
            ['lifts', 'kathleen', 1.5, 64, '5 Door to door, and he remembered how I take my tea.'],
            ['odd_jobs', 'rosalind', 1.5, 62, '5 Bookcase built, bathroom door planed, and he left the place tidier than he found it.', '5 Clear list, good light and a biscuit.'],
            ['guitar', 'owen', 1.0, 61, '5 Kwame makes you believe you are in the band.'],
            ['history', 'owen', 1.0, 58, '5 The best hour we have had at the readers’ group. Arthur had us all pulling levers.'],
            ['dance', 'priya', 1.0, 57, '5 I am ready for the wedding. More or less.'],
            ['winifred_phone', 'marcus', 1.0, 56, '5 I have rung six people back today. Marcus is a very patient young man.', '5 Winifred now texts faster than I do.'],
            ['cards', 'kathleen', 1.0, 54, '5 I made a card for my oldest friend. She rang to say it is on the mantelpiece.'],
            ['sharpening', 'stuart', 1.0, 52, '5 Hedge cutters as good as new.'],
            ['welsh', 'eilidh', 1.0, 50, '5 Nerys taught me a song and I have taught it to the fiddle.'],
            ['reading', 'winifred', 1.0, 48, '5 Owen does all the voices. I have asked for the next chapter.'],
            ['decorating', 'rhiannon', 3.0, 48, '5 The bedroom is the colour I have wanted for ten years.', '5 Rhiannon did the hard wall herself.'],
            ['history', 'janice', 1.0, 46, '5 Arthur brought his old lamp and we all had a turn.'],
            ['chutney', 'bronwen', 2.0, 44, '5 Eleven jars. I have already given nine of them away.', '5 Bronwen brought bread to go with it, so we had to taste.'],
            ['station_lifts', 'nerys', 1.5, 44, '5 There and back with three trays of seedlings on my lap.', '5 My car has never smelled better.'],
            ['lifts', 'desmond', 1.5, 41, '5 Yusuf even found a parking space at the hospital. Remarkable.'],
            ['nerys_door', 'tomasz', 1.0, 40, '5 It opens with one finger now. I keep opening it to show people.', '5 It only needed planing. And no more kicking.'],
            ['station_lifts', 'kathleen', 1.0, 36, '5 A lift, a chat and help with the heavy bag.', '5 Ready at the door, as always, with a biscuit for the road.'],
            ['cooking', 'delroy', 2.0, 34, '5 My wife says I can go again.'],
            ['bikes', 'owen', 1.0, 33, '5 Fixed at the repair café while I drank a coffee. Perfect.'],
            ['station_lifts', 'winifred', 1.0, 30, '5 Rosalind waited until my light was on before she drove off. So thoughtful.', '5 I learned the names of four trees on the way.'],
            ['tools', 'delroy', 0.5, 29, '5 Lent me the good ladder. That is trust.'],
            ['leila_bike', 'callum', 1.0, 26, '5 I fitted the second brake myself. Callum only watched.', '5 She did not need me at all by the end.'],
            ['clocks', 'beverley', 1.5, 22, '5 The kitchen radio works again and so do my mornings.'],
            ['photos', 'kwame', 1.5, 19, '5 Finally, a band photograph where we all have our eyes open.'],
            ['forms', 'noor', 1.0, 18, '5 Gillian explained every question before we answered it. I feel much more confident.'],
            ['walking', 'pauline', 1.5, 17, '5 My first exchange! I was nervous and I need not have been.', '5 Welcome to the timebank, Pauline.'],
            ['haircuts', 'delroy', 1.0, 16, '5 No paint left in it. A first.'],
            ['proofreading', 'eilidh', 1.0, 14, '5 Rosalind spotted that the date on my poster was wrong. Saved the whole event.', '5 Beautiful poster.'],
            ['gardening', 'nerys', 2.0, 12, '5 Two hours, one pond cleared and a very happy frog.'],
            ['sewing', 'rosalind', 1.0, 10, '5 My bag strap is stronger than when it was new.', '5 Always nice to see Rosalind.'],
            ['computers', 'winifred', 1.0, 8, '5 I can do video calls now. I have seen my sister’s new kitchen.'],
            ['van', 'leila', 1.5, 6, '5 An easel, a plan chest and four flights of stairs. Patrick did not complain once.', '5 I had been warned about the stairs.'],
            ['cooking', 'noor', 2.0, 4, '5 We taught each other a dish. I think we both won.', '5 Noor’s flatbread is better than mine and I am not even cross.'],
            ['yoga', 'rosalind', 1.0, 2, '5 Kind, clear and never in a hurry. My shoulders have forgiven me.'],
        ];

        // Regular arrangements. The most recent one carries the review.
        $regular = [
            ['arthur_dog', 'linda', 1.0, [235, 207, 179, 151, 123, 95, 67, 39, 11], '5 Biscuit sits by the door on the right day. I do not know how he knows.', '5 Biscuit is the best behaved dog in ' . self::TOWN . '.'],
            ['arthur_garden', 'desmond', 1.5, [230, 182, 135, 82, 31], '5 Tidy path, tidy beds and a good argument about roses.', '5 Arthur makes the tea and I do the weeding. It suits us both.'],
            ['yoga', 'gillian', 1.0, [196, 161, 126, 94, 59, 27], '5 My shoulders are grateful and so am I.'],
            ['gardening', 'maureen', 2.0, [205, 100, 15], '5 He comes, he prunes, he takes a slice of cake. The garden has never looked better.'],
            ['dogs', 'folasade', 1.0, [172, 129, 85, 43], '5 My old boy comes home tired and happy.'],
            ['chess', 'hector', 1.0, [158, 130, 98, 65, 37, 9], '5 I have beaten him once. We do not speak of it.', '5 Hector is getting dangerous.'],
            ['walking', 'linda', 1.5, [145, 99, 55], '5 A walk without having to hold a lead. Bliss.'],
            ['phone_calls', 'maureen', 0.5, [132, 104, 77, 49, 21], '5 I look forward to it all week.', '5 Maureen has the best stories.'],
            ['chess', 'stuart', 1.0, [116, 74, 24], '5 A good way to slow down after a night shift.'],
            ['spanish', 'meiling', 1.0, [90, 60, 32], '5 We are on to the past tense. Hector says there is no going back.'],
        ];
        foreach ($regular as $arrangement) {
            [$listing, $other, $hours, $days] = $arrangement;
            foreach ($days as $i => $day) {
                $reviews = $i === array_key_last($days) ? array_slice($arrangement, 4) : [];
                $exchanges[] = [$listing, $other, $hours, $day, ...$reviews];
            }
        }

        usort($exchanges, static fn (array $a, array $b): int => $b[3] <=> $a[3]);

        return $exchanges;
    }

    /**
     * Exchanges still under way: [listing, the other person, hours, days since asked, status, message, days until it happens].
     *
     * @return list<array{0: string, 1: string, 2: float, 3: int, 4: string, 5: string, 6: int|null}>
     */
    public static function openExchanges(): array
    {
        return [
            ['computers', 'ronald', 1.0, 47, 'cancelled', 'My record player will not talk to my computer. Can you help?', null],
            ['ronald_suppers', 'harpreet', 2.0, 9, 'accepted', 'Happy to. Shall we start with an omelette and work up?', 5],
            ['gillian_lift', 'rosalind', 1.5, 8, 'accepted', 'I am free that afternoon and can wait with you.', 3],
            ['station_lifts', 'maureen', 1.0, 6, 'pending_confirmation', 'Could you run me to the wool shop and back?', null],
            ['noor_english', 'gillian', 1.0, 6, 'accepted', 'I would enjoy that. Tuesday, after the coffee morning?', 6],
            ['harpreet_beds', 'stuart', 3.0, 5, 'in_progress', 'I can start this week. Two mornings should do it.', 0],
            ['van', 'pauline', 2.0, 3, 'pending_broker', 'I have an old mattress to take to the tip. It is on the ground floor.', 8],
            ['french', 'rosalind', 1.0, 3, 'pending_provider', 'I would like to try some French next. Do you have an evening free?', 7],
            ['decorating', 'winifred', 3.0, 2, 'pending_broker', 'My small back bedroom has not been painted since we moved in. Could you show me how to do it?', 12],
            ['rosalind_photos', 'marcus', 1.0, 1, 'pending_provider', 'I can help with this. An hour would make a good start, and I can show you how to keep it tidy.', 6],
        ];
    }

    /**
     * Hours given as a present: [from, to, hours, days ago, message].
     *
     * @return list<array{0: string, 1: string, 2: float, 3: int, 4: string}>
     */
    public static function gifts(): array
    {
        return [
            ['desmond', 'winifred', 2.0, 80, 'A couple of my spare hours to get you started. Welcome!'],
            ['harpreet', 'noor', 1.0, 35, 'Welcome to ' . self::TOWN . '. Spend it on something nice.'],
            ['delroy', 'pauline', 1.0, 20, 'For your curtain pole, or anything else.'],
        ];
    }
}
