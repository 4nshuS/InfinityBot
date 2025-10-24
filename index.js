require('dotenv').config({ path: '.env.local' });
const { Client, GatewayIntentBits, Routes, REST, SlashCommandBuilder, EmbedBuilder } = require('discord.js');
const { MongoClient, ObjectId } = require('mongodb');

const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent],
});

const mongoClient = new MongoClient(process.env.MONGODB_URI);
let db;

const productSessions = new Map();

// ready event - connect to Mongo & register slash commands
client.once('ready', async () => {
  await mongoClient.connect();
  db = mongoClient.db('devinfinity');
  console.log(`Bot is ready as ${client.user.tag}`);
  console.log(`Connected to MongoDB: ${db.databaseName}`);

  const commands = [
    new SlashCommandBuilder()
      .setName('addproduct')
      .setDescription('Start adding a new product'),
    new SlashCommandBuilder()
      .setName('listproducts')
      .setDescription('List all products in the database'),
    new SlashCommandBuilder()
      .setName('deleteproduct')
      .setDescription('Delete a product by ID')
      .addStringOption(option =>
        option.setName('id')
          .setDescription('Product ID to delete')
          .setRequired(true)),
  ].map(cmd => cmd.toJSON());

  const rest = new REST({ version: '10' }).setToken(process.env.DISCORD_BOT_TOKEN);
  const guildId = '1198323883443507230';
  await rest.put(Routes.applicationGuildCommands(client.user.id, guildId), { body: commands });
  console.log('Slash commands registered');
});

// handle slash commands
client.on('interactionCreate', async interaction => {
  if (!interaction.isCommand()) return;
  const { commandName } = interaction;

  if (commandName === 'addproduct') {
    productSessions.set(interaction.user.id, { step: 'name', channelId: interaction.channel.id });
    await interaction.reply('Product creation started. Please provide the product name in this channel.');
  }

  if (commandName === 'listproducts') {
    const products = await db.collection('products').find({}).toArray();
    if (products.length === 0) return interaction.reply('No products found.');

    const embed = new EmbedBuilder()
      .setTitle('All Products')
      .setColor(0x00e5ff)
      .setDescription(products.map(p => `**${p.name}** - ID: \`${p._id}\``).join('\n'));

    await interaction.reply({ embeds: [embed] });
  }

  if (commandName === 'deleteproduct') {
    const productId = interaction.options.getString('id');
    try {
      await db.collection('products').deleteOne({ _id: new ObjectId(productId) });
      await interaction.reply(`Product ${productId} deleted successfully.`);
    } catch (error) {
      await interaction.reply(`Error deleting product: ${error.message}`);
    }
  }
});

// message listener - product creation flow
client.on('messageCreate', async message => {
  if (message.author.bot) return;

  const session = productSessions.get(message.author.id);
  if (!session) return;
  if (message.channel.id !== session.channelId) return; // only respond in the channel where session started

  const content = message.content.trim();
  const userId = message.author.id;

  switch (session.step) {
    case 'name':
      session.name = content;
      session.step = 'description';
      await message.channel.send('Name saved. Now provide the description:');
      break;

    case 'description':
      session.description = content;
      session.step = 'documentation';
      await message.channel.send('Description saved. Provide documentation link (or type skip):');
      break;

    case 'documentation':
      session.documentation = content.toLowerCase() === 'skip' ? '' : content;
      session.step = 'credits';
      await message.channel.send('Documentation saved. Provide credits (or type skip):');
      break;

    case 'credits':
      session.credits = content.toLowerCase() === 'skip' ? '' : content;
      session.step = 'starImage';
      await message.channel.send('Credits saved. Upload the star image (main product image):');
      break;

    case 'starImage':
      if (message.attachments.size === 0) return await message.channel.send('Please upload an image.');
      session.starImage = message.attachments.first().url;
      session.step = 'productImages';
      session.productImages = [];
      await message.channel.send('Star image saved. Upload up to 5 product images (type done when finished):');
      break;

    case 'productImages':
      if (content.toLowerCase() === 'done') {
        try {
          const result = await db.collection('products').insertOne({
            name: session.name,
            description: session.description,
            documentation: session.documentation,
            credits: session.credits,
            starImage: session.starImage,
            productImages: session.productImages,
            createdAt: new Date(),
          });

          const embed = new EmbedBuilder()
            .setTitle('Product Created Successfully')
            .setColor(0x00e5ff)
            .addFields(
              { name: 'Name', value: session.name },
              { name: 'Description', value: session.description.substring(0, 100) + '...' },
              { name: 'Product ID', value: result.insertedId.toString() }
            )
            .setThumbnail(session.starImage)
            .setTimestamp();

          await message.channel.send({ embeds: [embed] });
          productSessions.delete(userId);
        } catch (err) {
          await message.channel.send('Error saving product: ' + err.message);
        }
        return;
      }

      if (message.attachments.size === 0) return await message.channel.send('Upload an image or type done.');
      session.productImages.push(message.attachments.first().url);
      await message.channel.send(`Image ${session.productImages.length}/5 saved. Upload next or type done.`);
      break;
  }

  productSessions.set(userId, session);
});

// login
client.login(process.env.DISCORD_BOT_TOKEN);
