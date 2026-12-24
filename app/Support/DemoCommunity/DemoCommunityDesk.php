<?php
// Copyright © 2024–2026 Jasper Ford
// SPDX-License-Identifier: AGPL-3.0-or-later
// Author: Jasper Ford
// See NOTICE file for attribution and acknowledgements.

declare(strict_types=1);

namespace App\Support\DemoCommunity;

/**
 * What is on the desks of the demo community's coordinator and administrator.
 *
 * 🔴 All of it is invented, and the rules in {@see DemoCommunityPeople} apply here too.
 */
final class DemoCommunityDesk
{
    /**
     * Offers that need extra care. The coordinator agrees to every exchange on them first.
     *
     * @return array<string, array{0: string, 1: string, 2: string, 3: string|null, 4: bool, 5: int}>
     *         listing => [level, kind of risk, note for staff, note members see, insurance needed, days since marked]
     */
    public static function careful(): array
    {
        return [
            'lifts' => ['high', 'safeguarding', 'Drives people who may be unwell. Licence and insurance seen.', 'The coordinator has seen Yusuf’s driving licence and insurance.', true, 300],
            'van' => ['medium', 'health_safety', 'Heavy lifting, and often stairs. Ask what is being moved before saying yes.', 'Please say how heavy it is and how many stairs there are.', true, 230],
            'yoga' => ['low', 'safeguarding', 'Visits people at home.', null, true, 201],
            'decorating' => ['medium', 'health_safety', 'Ladders, and old paint in older houses.', 'If your home is an older one, tell us before anybody sands the paint.', false, 175],
        ];
    }

    /** @return array<string, array{0: int, 1: bool}> who has asked for extra support => [days ago, seen by the coordinator] */
    public static function support(): array
    {
        return ['arthur' => [120, true], 'winifred' => [2, false]];
    }

    /** @return array<string, int> whose safeguarding check has been confirmed => days ago. Only they can contact the people above. */
    public static function checked(): array
    {
        return [
            'bernadette' => 690, 'yusuf' => 505, 'desmond' => 470, 'linda' => 440, 'folasade' => 400, 'rosalind' => 390, 'priya' => 380, 'callum' => 360,
            'gillian' => 370, 'meiling' => 340, 'sunita' => 300, 'delroy' => 260, 'beverley' => 250, 'owen' => 90, 'marcus' => 88, 'hector' => 150, 'stuart' => 125, 'janice' => 70,
        ];
    }

    /** @return array<string, int> who has asked for their check to be recorded => days ago */
    public static function askedForCheck(): array
    {
        return ['tomasz' => 4];
    }

    /** @return list<array{0: string, 1: string, 2: int, 3: int, 4: string}> [person, type, days since it began, days left, status] */
    public static function insurance(): array
    {
        return [
            ['yusuf', 'other', 160, 205, 'verified'],
            ['sunita', 'professional_indemnity', 215, 150, 'verified'],
            ['patrick', 'public_liability', 341, 24, 'verified'],
            ['stuart', 'public_liability', 5, 360, 'submitted'],
        ];
    }

    /**
     * First messages the coordinator gets a copy of, named by who wrote to whom.
     *
     * @return array<string, array{0: string, 1: int|null, 2: string|null, 3: string|null}>
     *         "from to" => [why, days ago it was dealt with, note, what was wrong with it]
     */
    public static function copies(): array
    {
        return [
            'stuart beverley' => ['first_contact', 11, 'Spoke to both. Stuart meant the petrol to fetch the panels, which is fine to share. Showed him how to put it.', 'Asked for money'],
            'rosalind gillian' => ['first_contact', 6, 'A kind offer. Nothing to do.', null],
            'rosalind sunita' => ['first_contact', 4, null, null],
            'gillian noor' => ['first_contact', 1, null, null],
            'pauline patrick' => ['new_member', null, null, null],
            'winifred delroy' => ['first_contact', null, null, null],
            'marcus rosalind' => ['first_contact', null, null, null],
        ];
    }

    /** @return array<string, array{0: string, 1: int, 2: int}> whose messages are being checked for a while => [why, days since it began, days left] */
    public static function watched(): array
    {
        return ['stuart' => ['A mix-up about petrol money. Checking his messages for a fortnight.', 11, 3]];
    }

    /** @return list<array{0: string, 1: string, 2: string, 3: string, 4: int}> [who reported it, listing, what they said, status, days ago] */
    public static function reports(): array
    {
        return [
            ['tomasz', 'tools', 'Gareth has one ladder but two of us have been promised it for the same day.', 'resolved', 27],
            ['maureen', 'cards', 'Janice has changed the day she is free. Could somebody ask her to update this?', 'open', 2],
        ];
    }

    /**
     * Matches between a member who asked for extra support and an offer.
     *
     * @return list<array{0: string, 1: string, 2: int, 3: list<string>, 4: string|null, 5: int, 6: string|null}>
     *         [for whom, listing, score, why, decision, days ago, note]
     */
    public static function matches(): array
    {
        return [
            ['arthur', 'reading', 86, ['Close to home', 'Free in the afternoons'], 'approved', 64, 'They will get on.'],
            ['winifred', 'proofreading', 71, ['Close to home', 'Offers help with letters'], null, 1, null],
        ];
    }

    /** @return list<array{0: string, 1: string, 2: string, 3: string, 4: bool, 5: int}> private notes: [about, by, kind, words, pinned, days ago] */
    public static function notes(): array
    {
        return [
            ['arthur', 'bernadette', 'support', 'Likes visits after lunch. The side gate is easier than the front step.', true, 118],
            ['winifred', 'bernadette', 'onboarding', 'Would rather have a phone call than an email. Her neighbour helps her with the website.', true, 84],
            ['callum', 'philippa', 'outreach', 'Happy to talk about the repair café to other groups.', false, 52],
            ['pauline', 'bernadette', 'onboarding', 'Came to two coffee mornings before she joined. Introduced her to Rhiannon for a first walk.', false, 21],
            ['stuart', 'bernadette', 'follow_up', 'Talked about petrol money. All clear now.', false, 10],
            ['noor', 'bernadette', 'follow_up', 'Would like to practise her English. Gillian has offered an hour a week.', false, 6],
        ];
    }

    /**
     * @return list<array{0: string, 1: string|null, 2: string, 3: string, 4: string, 5: string, 6: int, 7: int}>
     *         [whose job, about, title, more, priority, status, days until due, days since added]
     */
    public static function tasks(): array
    {
        return [
            ['philippa', null, 'Send out the agenda for the members’ meeting', 'Ask the hall for the big table as well.', 'low', 'completed', -9, 20],
            ['philippa', null, 'Thank the hall for the longer opening hours', 'A card from Janice would be nice.', 'low', 'pending', -1, 8],
            ['bernadette', 'pauline', 'Ring Pauline after her first month', 'Ask how the walk went and whether the curtain pole is up.', 'medium', 'pending', 6, 4],
            ['philippa', null, 'Look at the community radio’s application', 'They would like to be listed as an organisation.', 'medium', 'pending', 2, 3],
            ['bernadette', 'winifred', 'Visit Winifred before the decorating starts', 'Meet her and Delroy together and look at the walls.', 'high', 'in_progress', 5, 2],
            ['beverley', null, 'Ring the two people who are waiting to join', 'Bernadette has read what they wrote. Ask how they heard about us.', 'high', 'pending', 1, 2],
            ['beverley', null, 'Find a second person for the welcome desk', 'Rosalind cannot be there every week.', 'low', 'pending', 9, 5],
            ['meiling', null, 'Print the hours report for the members’ meeting', 'One page, in large print.', 'medium', 'pending', 4, 6],
            ['meiling', null, 'Go through the list of who can sign in as staff', 'Philippa and I do this together.', 'low', 'pending', 15, 3],
            ['philippa', 'patrick', 'Ask Patrick for his new insurance certificate', 'The one we have runs out in a few weeks.', 'high', 'pending', 12, 1],
        ];
    }

    /** @return array<string, list<string>> tag => people */
    public static function tags(): array
    {
        return [
            'Drivers' => ['yusuf', 'rosalind', 'patrick'],
            'Phone, not email' => ['arthur', 'winifred', 'ronald'],
            'Repair café' => ['callum', 'tomasz', 'graham', 'ronald'],
            'Talks to other groups' => ['callum', 'arthur', 'eilidh'],
        ];
    }

    /** @return list<array{0: string, 1: string, 2: string, 3: int, 4: bool, 5: int}> [subject, preview, content, days ago, sent, how many opened it] */
    public static function newsletters(): array
    {
        return [
            ['Come to the coffee morning', 'Every Tuesday, and there is always cake.', '<h2>Come to the coffee morning</h2><p>We are in the hall every Tuesday morning. Bring a neighbour, a question or a cake.</p><p>New members get a proper welcome and a seat near the biscuits.</p>', 54, true, 24],
            ['Five things to do with an hour', 'Mend it, learn it, or have company for it.', '<h2>Five things to do with an hour</h2><ul><li>Learn to bake a loaf with Bronwen.</li><li>Take your bicycle to Callum.</li><li>Have Rosalind check a letter.</li><li>Walk the canal with Rhiannon.</li><li>Lose at chess to Arthur.</li></ul>', 26, true, 27],
            ['Meet our newest members', 'Say hello to Pauline and Noor.', '<h2>Meet our newest members</h2><p>Pauline came to a coffee morning to see what it was all about, and came back. Noor bakes, types quickly and would like to practise her English.</p>', 2, false, 0],
        ];
    }
}
